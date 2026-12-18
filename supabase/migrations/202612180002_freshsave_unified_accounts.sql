-- Keep login IDs, stores and the rescue ledger. Move only stock that is free to use.
begin;

lock table public.batches, public.listings, public.reservations in share row exclusive mode;

alter table public.batches add column transferred_quantity integer not null default 0
  check (transferred_quantity between 0 and quantity);

with legacy_stock as materialized (
  select b.*, greatest(0, b.quantity - freshsave_private.batch_allocated(b.id)) as remaining
  from public.batches b
  join public.profiles p on p.id = b.owner
  where p.role = 'retailer' and b.verification <> 'dismissed'
    and b.details->>'source' is distinct from 'direct'
), moved as (
  insert into public.inventory (id, owner, quantity, expiry, date_type, purchased, added_at, details)
  select id, owner, remaining, expiry, date_type, recorded, added_at,
    details || jsonb_build_object('initial', remaining, 'status', 'active', 'log', '[]'::jsonb)
  from legacy_stock where remaining > 0
  returning id, quantity
)
update public.batches b set transferred_quantity = moved.quantity from moved where b.id = moved.id;

create or replace function freshsave_private.batch_allocated(batch uuid, excluding uuid default null) returns integer
language sql stable set search_path = '' as $$
  select b.transferred_quantity + coalesce((
    select sum(u.handed + l.removed_qty
      + case when l.status in ('active', 'pending') and l.id is distinct from excluding
          then u.held + u.available else 0 end)::integer
    from public.listings l cross join lateral freshsave_private.ledger(l) u
    where l.batch_id = b.id
  ), 0)
  from public.batches b where b.id = batch
$$;

update public.profiles set role = 'individual' where role = 'retailer';
alter table public.profiles
  alter column role set default 'individual',
  add constraint profiles_single_account check (role = 'individual');

drop trigger capture_retailer_application on auth.users;
drop function freshsave_private.capture_retailer_application();
drop function public.freshsave_approve_retailer(uuid);

create or replace function freshsave_private.manage_listing(action text, input jsonb, actor uuid) returns void
language plpgsql set search_path = '' as $$
declare
  l public.listings;
  r public.reservations;
  g record;
  expired boolean;
begin
  select * into l from public.listings where id = (input->>'id')::uuid and seller_id = actor;
  if not found then perform freshsave_private.fail('This listing is unavailable for your account.', 'FS002'); end if;
  perform 1 from public.batches where id = l.batch_id for update;
  select * into l from public.listings where id = l.id for update;
  expired := freshsave_private.shop_day(clock_timestamp()) > freshsave_private.last_pickup(l.expiry, l.date_type);
  if action = 'moveListing' then
    if l.status = 'active' and l.moved then return; end if;
    if l.status <> 'pending' or expired or freshsave_private.shop_time(l.pickup_until, l.closes_at) <= clock_timestamp() then
      perform freshsave_private.fail('This listing can no longer be made visible.', 'FS003');
    end if;
    update public.listings set status = 'active', moved = true where id = l.id;
    perform freshsave_private.activity(actor, 'basket', 'Published listing ' || l.product_name);
    return;
  end if;
  if l.status in ('closed', 'removed') then return; end if;
  perform freshsave_private.expire_listing(l.id, clock_timestamp());
  for r in select * from public.reservations where listing_id = l.id and status in ('pending', 'confirmed') order by id for update loop
    if (input->>'cancelOpen')::boolean is not true then perform freshsave_private.fail('Resolve open reservations first.', 'FS003'); end if;
    update public.reservations set status = 'cancelled', decided_by = 'seller', decided_at = now(), reason = 'Listing withdrawn by the seller' where id = r.id;
    perform freshsave_private.record_event(r, 'cancelled', '{"by":"seller"}');
    perform freshsave_private.tell(r.buyer_id, 'Reservation cancelled', l.product_name, r.id);
  end loop;
  select * into g from freshsave_private.ledger(l);
  update public.listings set status = 'closed', closed_at = now(), withdrawn = withdrawn + g.available,
    removed_qty = removed_qty + case when expired then g.available else 0 end where id = l.id;
  perform freshsave_private.activity(actor, 'basket', 'Closed listing ' || l.product_name);
end;
$$;

create or replace function public.freshsave_seller_command(action text, input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  person public.profiles;
  area record;
  saved jsonb;
  display_name text := trim(input->>'name');
  address text := trim(input->>'address');
begin
  select * into person from public.profiles where id = actor;
  if not found then perform freshsave_private.fail('Sign in and complete your profile first.', 'FS002'); end if;

  if action = 'sellerPickup' then
    select * into area from freshsave_private.area(person.loc);
    if not found or coalesce(length(display_name),0) not between 2 and 100
      or coalesce(length(address),0) not between 8 and 300 then
      perform freshsave_private.fail('Enter a seller name and a public pickup address.');
    end if;
    insert into public.stores (id, name, address, x, y)
      values (actor, display_name, address, area.x, area.y)
      on conflict (id) do update
        set name = excluded.name, address = excluded.address, x = excluded.x, y = excluded.y;
    return null;
  end if;

  if not exists (select 1 from public.stores where id = actor) then
    perform freshsave_private.fail('Set up your public pickup location first.', 'FS002');
  end if;
  if action = 'offerBatch' then
    if input->>'batchId' is not null then
      perform freshsave_private.fail('Create a listing from Sell food.', 'FS002');
    end if;
    saved := freshsave_private.offer_batch(input, actor);
    if input->>'id' is null and (input->>'setAside')::boolean is true then
      perform freshsave_private.manage_listing('moveListing', jsonb_build_object('id', saved), actor);
    end if;
    return saved;
  elsif action in ('moveListing', 'closeListing') then
    perform freshsave_private.manage_listing(action, input, actor);
    return null;
  end if;
  perform freshsave_private.fail('This operation is unavailable.');
  return null;
exception
  when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
    perform freshsave_private.fail('One of the fields has an invalid value.');
    return null;
end;
$$;


create or replace function freshsave_private.reminders(person public.profiles) returns void
language sql set search_path = '' as $$
  with today as (select freshsave_private.shop_day(now()) as day),
  owned as (
    select id, details->>'name' as name, expiry
      from public.inventory where owner = person.id and quantity > 0

  ),
  due as (
    select owned.*, expiry - day as delta, case when expiry < day then 'expired' when expiry - day <= 1 then 'd1'
      when expiry - day <= 3 then 'd3' when expiry - day <= 7 then 'd7' end pref
    from owned cross join today where expiry <= day + 7
  )
  insert into public.notifications(owner, category, title, subtitle, href, dedupe_key)
  select person.id, case when pref = 'expired' then 'expired' else 'expiry' end,
    name || case when delta < 0 then ' is past its printed date' when delta = 0 then ' expires today' when delta = 1 then ' expires tomorrow'
      else ' expires in ' || delta || ' days' end,
    'Date on pack · ' || expiry, '/inventory', 'inv:' || id || ':' || pref || ':' || expiry
  from due where (person.prefs->>pref)::boolean
  on conflict (owner,dedupe_key) do nothing
$$;

-- Today reads the seller’s offers and the listing editor reads its own ledger.
create or replace function public.freshsave_view(page text, options jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  person public.profiles;
  session_value jsonb;
  own_store jsonb;
  reservations jsonb := '[]';
  inventory jsonb := '[]';
  batches jsonb := '[]';
  listings jsonb := '[]';
  stores jsonb := '{}';
  notices jsonb := '[]';
  notice_counts jsonb;
  activities jsonb := '[]';
  area_value text;
  skip integer := least(greatest(coalesce((options->>'offset')::integer,0),0),100000);
  row_id uuid;
  source_id uuid;
  current_seller uuid;
  current_category text;
  current_batch uuid;
  may_read boolean;
  greater_count boolean := false;
  page_size integer := 100;
  inventory_total integer;
  inventory_result jsonb;
  inventory_counts jsonb;
  unread_total bigint;
begin
  select * into person from public.profiles where id = actor;
  if not found then return jsonb_build_object('session',null); end if;
  if options->>'id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then row_id := (options->>'id')::uuid; end if;
  if options->>'from' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then source_id := (options->>'from')::uuid; end if;
  area_value := coalesce(options->>'area',person.loc);
  select freshsave_private.store_json(s) into own_store from public.stores s where s.id = actor;
  session_value := jsonb_build_object(
    'user',jsonb_build_object('id',actor,'sellerId',actor,'role',person.role,'name',person.name,'email',coalesce(auth.jwt()->>'email',''),
      'loc',person.loc,'joined',freshsave_private.epoch(person.joined),'onboard',person.onboard,'prefs',person.prefs),
    'store',coalesce(own_store,jsonb_build_object('id',actor,'role','individual','name',person.name,'area','Private area',
      'kind','Individual','hours','n/a','x',0,'y',0,'hue','#4f6f55'))
  );
  perform freshsave_private.reminders(person);

  if page = 'reservation' and row_id is not null then
    select l.id, r.seller_id into source_id,current_seller
    from public.reservations r join public.listings l on r.listing_id = l.id
    where r.id = row_id and actor in (r.buyer_id,r.seller_id);
  elsif page = 'item' then
    select l.seller_id,l.category into current_seller,current_category from public.listings l
    where l.id = row_id and (l.status = 'active' and l.moved or l.seller_id = actor or exists (
      select 1 from public.reservations r where r.listing_id = l.id and r.buyer_id = actor
    ));
  elsif page = 'seller' then current_seller := row_id;
  elsif page in ('sell','basket') then
    select batch_id into current_batch from public.listings where id = coalesce(row_id,source_id) and seller_id = actor;
  end if;

  select coalesce(jsonb_agg(value order by priority, sort_key desc,id),'[]') into reservations
  from (
    select r.id, freshsave_private.reservation_json(r,actor) value,
      case when r.status in ('pending','confirmed') then 0 else 1 end priority, r.created_at sort_key
    from public.reservations r
    where actor in (r.buyer_id,r.seller_id) and (
      (page = 'reservation' and r.id = row_id) or (page = 'item' and r.listing_id = row_id)
      or page in ('reservations','impact','dashboard') or (page not in ('reservation','item') and r.status in ('pending','confirmed'))
    )
    order by priority, sort_key desc,id
    limit 100 offset case when page = 'reservations' then skip else 0 end
  ) q;

  if page = 'inventory' and options ? 'inventoryStatus' then
    inventory_result := freshsave_private.inventory_page(
      actor, options, case when options->>'item' is null then skip else 0 end, page_size
    );
    inventory := inventory_result->'items';
    inventory_counts := inventory_result->'counts';
  elsif page in ('inventory','item','dashboard','impact') then
    select coalesce(jsonb_agg(details || jsonb_build_object('id',id,'owner',owner,'qty',quantity,'expiry',expiry,
      'expiryType',date_type,'purchased',purchased,'addedAt',freshsave_private.epoch(added_at)) order by expiry,id),'[]')
    into inventory from (select * from public.inventory where owner = actor order by expiry,id limit 100
      offset case when page = 'inventory' then skip else 0 end) q;
  end if;
  if page = 'sell' and current_batch is not null then
    select coalesce(jsonb_agg(details || jsonb_build_object('id',id,'owner',owner,'qty',quantity,'expiry',expiry,'expiryType',date_type,
      'recorded',recorded,'addedAt',freshsave_private.epoch(added_at),'verify',verification,'counted',counted,
      'verifiedAt',freshsave_private.epoch(verified_at),'transferred',transferred_quantity) order by expiry,id),'[]') into batches
    from public.batches where owner = actor and id = current_batch;
  end if;

  if page in ('market','seller') then
    with near as (
      select l, l.id as id, l.posted_at, l.price_sen, l.original_sen, l.expiry,
        freshsave_private.shop_time(l.pickup_until,l.closes_at) as cutoff,
        greatest(0.3, round((sqrt(power(a.x - s.x,2) + power(a.y - s.y,2)) * 7)::numeric) / 10) as distance
      from public.listings l join public.stores s on l.seller_id = s.id cross join freshsave_private.area(area_value) a
      where l.status = 'active' and l.moved and l.pickup_until >= freshsave_private.shop_day(now())
      and freshsave_private.seller_response_deadline(now(),l.pickup_until,l.opens_at,l.closes_at) is not null
      and (page <> 'seller' or l.seller_id = row_id) and (options->>'cat' is null or l.category = options->>'cat')
      and (coalesce(options->>'search','') = '' or concat_ws(' ',l.product_name,l.category,s.name,l.details->>'desc') ilike '%' || (options->>'search') || '%')
      and l.price_sen >= case when options->>'min' ~ '^[0-9]+(\.[0-9]+)?$' then (options->>'min')::numeric * 100 else 0 end
      and l.price_sen <= case when options->>'max' ~ '^[0-9]+(\.[0-9]+)?$' then (options->>'max')::numeric * 100 else l.price_sen end
      and coalesce(nullif(options->>'dateType','all'),l.date_type::text) = l.date_type::text
      and l.expiry <= case when options->>'expiry' in ('3','7') then freshsave_private.shop_day(now()) + (options->>'expiry')::integer else l.expiry end
      and l.pickup_until <= case when options->>'collect' in ('0','2') then freshsave_private.shop_day(now()) + (options->>'collect')::integer else l.pickup_until end
      and (select available from freshsave_private.ledger(l)) > 0
    ), ranked as (
      select *, row_number() over (order by
        case when options->>'sort' = 'collect' then cutoff end,
        case when options->>'sort' = 'low' then price_sen end,
        case when options->>'sort' = 'disc' then price_sen::numeric / original_sen end,
        case when options->>'sort' = 'exp' then expiry end,
        case when options->>'sort' = 'new' then posted_at end desc,
        distance,posted_at desc,id) as ordinal from near
      where distance <= coalesce(nullif(options->>'distance','all')::numeric, 1000)
    ), windowed as (
      select * from ranked order by ordinal limit 25 offset skip
    )
    select coalesce(jsonb_agg(freshsave_private.listing_json(l) order by ordinal) filter(where ordinal <= skip + 24),'[]'),
      count(*) > 24 into listings,greater_count from windowed;
  elsif page in ('item','reservation','listings','sell','basket','batch','batches','dashboard','impact') then
    select coalesce(jsonb_agg(freshsave_private.listing_json(l) order by (l).posted_at desc,(l).id),'[]')
    into listings from (
      select l from public.listings l where
        (page = 'item' and current_seller is not null and (
          l.id = row_id or (l.status = 'active' and l.moved
            and (l.seller_id = current_seller or l.category = current_category)
            and l.pickup_until >= freshsave_private.shop_day(now())
            and freshsave_private.seller_response_deadline(now(),l.pickup_until,l.opens_at,l.closes_at) is not null
            and (select available from freshsave_private.ledger(l)) > 0)
        ))
        or (page = 'reservation' and l.id = source_id)
        or (l.seller_id = actor and (
          page in ('listings','batches','dashboard','impact') or (page = 'basket' and (row_id is null or l.id = row_id))
          or (page = 'batch' and l.batch_id = row_id) or (page = 'sell' and (row_id is null and source_id is null or l.id in (row_id,source_id) or l.batch_id = current_batch))
        ))
      order by case when page = 'item' and l.id = row_id then 0 else 1 end, l.posted_at desc,l.id
      limit case when page = 'item' then 13 else 100 end offset case when page = 'listings' then skip else 0 end
    ) q;
  end if;
  select coalesce(jsonb_object_agg(s.id::text,freshsave_private.store_json(s)),'{}') into stores
  from public.stores s where s.id = actor or s.id = current_seller or exists (
    select 1 from jsonb_array_elements(listings) entry where entry->>'seller' = s.id::text
  );
  select count(*) into unread_total from public.notifications where owner = actor and unread and cleared_at is null;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'user',owner,'type',category,'text',title,'sub',subtitle,
    'href',href,'at',freshsave_private.epoch(created_at),'unread',unread) order by created_at desc,id),'[]') into notices
  from (select * from public.notifications where owner = actor and cleared_at is null order by created_at desc,id
    limit case when page = 'notifications' then 100 else 20 end
    offset case when page = 'notifications' then skip else 0 end) q;
  if page in ('dashboard','impact') then
    select coalesce(jsonb_agg(jsonb_build_object('user',owner,'icon',icon,'text',detail,'at',freshsave_private.epoch(created_at)) order by created_at desc,id),'[]')
    into activities from (select * from public.activity where owner = actor order by created_at desc,id limit 25) q;
  end if;
  case page
    when 'market' then page_size := 24;
    when 'reservations' then greater_count := exists(select 1 from public.reservations where actor in (buyer_id,seller_id) limit 1 offset skip + page_size);
    when 'inventory' then
      if inventory_result is null then
        greater_count := exists(select 1 from public.inventory where owner = actor limit 1 offset skip + page_size);
        select count(*) into inventory_total from public.inventory where owner = actor and details->>'status' = 'active';
      else
        greater_count := (inventory_result->>'more')::boolean;
        inventory_total := (inventory_counts->>'active')::integer;
      end if;
    when 'listings' then greater_count := exists(select 1 from public.listings where seller_id = actor limit 1 offset skip + page_size);
    when 'notifications' then
      greater_count := exists(select 1 from public.notifications where owner = actor and cleared_at is null limit 1 offset skip + page_size);
      select jsonb_build_object('read', count(*) filter (where not unread), 'unread', count(*) filter (where unread))
        into notice_counts from public.notifications where owner = actor and cleared_at is null;
    else null;
  end case;
  return jsonb_build_object('session',session_value,'reservations',reservations,'inventory',inventory,'inventoryTotal',inventory_total,'inventoryCounts',inventory_counts,'batches',batches,
    'listings',listings,'stores',stores,'notifs',notices,'notificationCounts',notice_counts,'unreadTotal',unread_total,
    'activity',activities,'more',greater_count,'pageSize',page_size,'area',options->>'area');
end;
$$;

revoke execute on function public.freshsave_claim_label_scan(uuid) from service_role;

commit;
