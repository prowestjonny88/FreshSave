create or replace function freshsave_private.save_food(input jsonb, person public.profiles) returns jsonb
language plpgsql set search_path = '' as $$
declare
  row_id uuid := (input->>'id')::uuid;
  name_value text := trim(input->>'name');
  category text := input->>'cat';
  qty integer := (input->>'qty')::integer;
  printed date;
  date_kind public.printed_date_type := (input->>'expiryType')::public.printed_date_type;
  recorded_date date := (input->>'date')::date;
  b public.batches;
  i public.inventory;
  prior jsonb := '{}';
  content jsonb;
  previous_date date;
  previous_type public.printed_date_type;
  minimum integer;
begin
  if coalesce(length(name_value), 0) < 2 then perform freshsave_private.fail('Enter the product name.', 'FS001', 'name'); end if;
  if freshsave_private.valid_category(category) is not true then perform freshsave_private.fail('Choose a category.', 'FS001', 'cat'); end if;
  if qty is null or qty < 1 then perform freshsave_private.fail('Enter a whole number of at least 1.', 'FS001', 'qty'); end if;
  if coalesce(input->>'expiry', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    perform freshsave_private.fail('Enter the date printed on the pack.', 'FS001', 'expiry');
  end if;
  begin
    printed := (input->>'expiry')::date;
  exception when invalid_datetime_format or datetime_field_overflow then
    perform freshsave_private.fail('Enter a valid date printed on the pack.', 'FS001', 'expiry');
  end;
  if date_kind is null then
    perform freshsave_private.fail('Choose the date type printed on the pack.', 'FS001', 'expiryType');
  end if;
  if recorded_date is null or recorded_date > freshsave_private.shop_day(now()) then
    perform freshsave_private.fail('Enter a date up to today.', 'FS001', 'date');
  end if;
  if row_id is not null and person.role = 'retailer' then
    select * into b from public.batches where id = row_id and owner = person.id for update;
    if not found then perform freshsave_private.fail('This batch is unavailable for your account.', 'FS002'); end if;
    if b.verification <> 'unverified' then perform freshsave_private.fail('Count the batch again before correcting its details.', 'FS003'); end if;
    minimum := freshsave_private.batch_allocated(b.id);
    if qty < minimum then perform freshsave_private.fail('At least ' || minimum || ' units have already been accounted for.', 'FS004', 'qty'); end if;
    prior := b.details;
    previous_date := b.expiry; previous_type := b.date_type;
    if b.expiry <> printed then
      prior := jsonb_set(prior, '{history}', coalesce(prior->'history','[]') || jsonb_build_array(
        jsonb_build_object('at', freshsave_private.epoch(now()), 'field','expiry', 'from', b.expiry, 'to', printed)));
    end if;
  elsif row_id is not null then
    select * into i from public.inventory where id = row_id and owner = person.id for update;
    if not found then perform freshsave_private.fail('This item is unavailable for your account.', 'FS002'); end if;
    if i.details->>'status' <> 'active' then perform freshsave_private.fail('Restore this item before editing it.', 'FS003'); end if;
    prior := i.details;
    previous_date := i.expiry; previous_type := i.date_type;
  end if;
  if (printed is distinct from previous_date or date_kind is distinct from previous_type) and (input->>'confirmed')::boolean is not true then
    perform freshsave_private.fail('Tick the box to confirm you have checked the date against the pack.', 'FS001', 'ok');
  end if;
  perform freshsave_private.verify_photo(input->>'photo', person.id);
  content := prior || jsonb_strip_nulls(jsonb_build_object(
    'name', name_value, 'cat', category, 'kind', coalesce(input->>'kind', prior->>'kind', freshsave_private.kind(category)),
    'barcode', input->>'barcode', 'photo', input->>'photo'
  ));
  if person.role = 'retailer' then
    if row_id is null then
      insert into public.batches(owner, quantity, expiry, date_type, recorded, details)
      values (person.id, qty, printed, date_kind, recorded_date, content || '{"history":[]}') returning id into row_id;
    else update public.batches set quantity = qty, expiry = printed, date_type = date_kind, recorded = recorded_date, details = content where id = row_id;
    end if;
  elsif row_id is null then
    insert into public.inventory(owner, quantity, expiry, date_type, purchased, details)
    values (person.id, qty, printed, date_kind, recorded_date, content || jsonb_build_object('initial',qty,'status','active','log','[]'::jsonb)) returning id into row_id;
  else
    update public.inventory set quantity = qty, expiry = printed, date_type = date_kind, purchased = recorded_date,
      details = content || jsonb_build_object('initial', greatest(qty, (prior->>'initial')::integer)) where id = row_id;
  end if;
  perform freshsave_private.activity(person.id, 'box', name_value || ' saved');
  return to_jsonb(row_id);
end;
$$;

-- Inventory filters and ordering must run before the page is selected.
create function freshsave_private.inventory_page(
  actor uuid, options jsonb, skip integer, page_size integer
) returns jsonb
language sql stable set search_path = '' as $$
  with owned as materialized (
    select i.*, details->>'status' as item_status,
      expiry - freshsave_private.shop_day(now()) as days_left
    from public.inventory i
    where i.owner = actor
  ), counts as (
    select jsonb_build_object(
      'active', count(*) filter (where item_status = 'active'),
      'd1', count(*) filter (where item_status = 'active' and days_left between 0 and 1),
      'd3', count(*) filter (where item_status = 'active' and days_left between 0 and 3),
      'd7', count(*) filter (where item_status = 'active' and days_left between 0 and 7),
      'expired', count(*) filter (where item_status = 'active' and days_left < 0),
      'history', count(*) filter (where item_status <> 'active')
    ) as value
    from owned
  ), ranked as (
    select i.*, row_number() over (order by
      case when options->>'inventoryStatus' = 'history' then (details->>'closedAt')::bigint end desc nulls last,
      case when options->>'inventoryStatus' <> 'history' and options->>'sort' = 'name'
        then lower(details->>'name') end,
      case when options->>'inventoryStatus' <> 'history' and options->>'sort' = 'qty'
        then quantity end desc nulls last,
      expiry, id
    ) as ordinal
    from owned i
    where
      case when options->>'item' is not null then i.id::text = lower(options->>'item')
      else
        (case options->>'inventoryStatus'
          when 'history' then item_status <> 'active'
          when 'expired' then item_status = 'active' and days_left < 0
          when 'd1' then item_status = 'active' and days_left between 0 and 1
          when 'd3' then item_status = 'active' and days_left between 0 and 3
          when 'd7' then item_status = 'active' and days_left between 0 and 7
          when 'fresh' then item_status = 'active' and days_left > 7
          else item_status = 'active'
        end)
        and strpos(lower(coalesce(details->>'name','')), lower(coalesce(options->>'search',''))) > 0
        and (jsonb_typeof(options->'inventoryCategories') is distinct from 'array'
          or (options->'inventoryCategories') ? (details->>'cat'))
      end
  ), windowed as (
    select * from ranked order by ordinal limit page_size + 1 offset skip
  ), items as (
    select coalesce(jsonb_agg(details || jsonb_build_object(
      'id',id,'owner',owner,'qty',quantity,'expiry',expiry,'expiryType',date_type,
      'purchased',purchased,'addedAt',freshsave_private.epoch(added_at)
    ) order by ordinal) filter (where ordinal <= skip + page_size), '[]') as value,
      count(*) > page_size as more
    from windowed
  )
  select jsonb_build_object('counts', counts.value, 'items', items.value, 'more', items.more)
  from counts cross join items
$$;

revoke all on function freshsave_private.inventory_page(uuid,jsonb,integer,integer) from public, anon, authenticated;

create index notifications_owner_unread on public.notifications(owner)
  where unread and cleared_at is null;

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
  if person.role = 'retailer' and page in ('batches','batch','sell','basket','listings','dashboard','impact') then
    select coalesce(jsonb_agg(details || jsonb_build_object('id',id,'owner',owner,'qty',quantity,'expiry',expiry,'expiryType',date_type,
      'recorded',recorded,'addedAt',freshsave_private.epoch(added_at),'verify',verification,'counted',counted,
      'verifiedAt',freshsave_private.epoch(verified_at)) order by expiry,id),'[]') into batches
    from (select * from public.batches where owner = actor and (page <> 'batch' or id = row_id)
      and (current_batch is null or id = current_batch) order by expiry,id limit 100) q;
  end if;

  if page in ('market','seller') or (page = 'dashboard' and person.role = 'individual') then
    with near as (
      select l, l.id as id, l.posted_at, l.price_sen, l.original_sen, l.expiry,
        freshsave_private.shop_time(l.pickup_until,l.closes_at) as cutoff,
        greatest(0.3, round((sqrt(power(a.x - s.x,2) + power(a.y - s.y,2)) * 7)::numeric) / 10) as distance
      from public.listings l join public.stores s on l.seller_id = s.id cross join freshsave_private.area(area_value) a
      where l.status = 'active' and l.moved and freshsave_private.shop_time(l.pickup_until,l.closes_at) >= now() + interval '30 minutes'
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
            and freshsave_private.shop_time(l.pickup_until,l.closes_at) >= now() + interval '30 minutes'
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
revoke all on function public.freshsave_view(text,jsonb) from public, anon;
grant execute on function public.freshsave_view(text,jsonb) to authenticated;
