-- Household stock stays private. Existing listings have no source.
alter table public.listings add column food_id uuid references public.inventory(id),
  add column publish_id uuid, add column returned_at timestamptz;
revoke select on public.listings from authenticated;
do $$
declare cols text;
begin
 select string_agg(quote_ident(attname),',') into cols from pg_attribute
 where attrelid='public.listings'::regclass and attnum>0 and not attisdropped
   and attname not in ('food_id','publish_id','returned_at');
 execute format('grant select (%s) on public.listings to authenticated',cols);
end;
$$;
create unique index listing_request on public.listings(seller_id,publish_id) where publish_id is not null;
create index pending_returns on public.listings(pickup_until) where food_id is not null and returned_at is null;
alter table public.stores add column pin jsonb check(pin is null or
  (jsonb_typeof(pin)='array' and jsonb_array_length(pin)=2 and
   jsonb_typeof(pin->0)='number' and jsonb_typeof(pin->1)='number' and
   (pin->>0)::numeric between -90 and 90 and (pin->>1)::numeric between -180 and 180));

create function freshsave_private.distance_km(a jsonb,b jsonb) returns double precision
language sql immutable strict set search_path='' as $$
 select 12742*asin(sqrt(least(1.0,
   power(sin(radians((a->>0)::float8-(b->>0)::float8)/2),2)
   +cos(radians((a->>0)::float8))*cos(radians((b->>0)::float8))
   *power(sin(radians((a->>1)::float8-(b->>1)::float8)/2),2))))
$$;

create function freshsave_private.return_food() returns trigger
language plpgsql set search_path='' as $$
declare i public.inventory; n integer;
begin
 if new.food_id is null or new.returned_at is not null or new.status <> 'closed' then return new; end if;
 new.returned_at := now();
 n := new.withdrawn;
 if n=0 then return new; end if;
 select * into strict i from public.inventory where id=new.food_id and owner=new.seller_id for update;
 if i.details->>'status'='active' and i.details->>'name'=new.product_name and i.details->>'cat'=new.category
   and i.expiry=new.expiry and i.date_type=new.date_type then
   update public.inventory set quantity=quantity+n where id=i.id;
 else
   insert into public.inventory(owner,quantity,expiry,date_type,purchased,details)
   values(i.owner,n,new.expiry,new.date_type,i.purchased,jsonb_build_object('name',new.product_name,'cat',new.category,
    'kind',new.details->>'kind','initial',n,'status','active','log','[]'::jsonb));
 end if;
 return new;
end;
$$;
create trigger return_food before update of status on public.listings for each row execute function freshsave_private.return_food();

create function freshsave_private.close_due_food() returns void
language plpgsql security definer set search_path='' as $$
declare l public.listings;
begin
 for l in select * from public.listings x where food_id is not null and returned_at is null and status='active'
   and freshsave_private.shop_time(pickup_until,closes_at)<=now()
   and not exists(select 1 from public.reservations where listing_id=x.id and status in ('pending','confirmed'))
   order by food_id,id loop
   perform 1 from public.inventory where id=l.food_id for update;
   perform freshsave_private.manage_listing('closeListing',jsonb_build_object('id',l.id),l.seller_id);
 end loop;
end;
$$;
revoke all on function freshsave_private.close_due_food(), freshsave_private.return_food() from public,anon,authenticated;
select cron.schedule('freshsave-return-food','* * * * *','select freshsave_private.close_due_food()');

create or replace function freshsave_private.store_json(s public.stores) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id',s.id,'role',p.role,'name',s.name,'area',s.address,
    'kind',case when p.role = 'retailer' then 'Retailer' else 'Individual' end,
    'hours','See listing collection hours','x',s.x,'y',s.y,'hue','#4f6f55',
    'defaultInstr',s.default_instructions,'pickupReady',true,'pin',s.pin)
    from public.profiles p where p.id = s.id
$$;

create or replace function freshsave_private.listing_json(l public.listings) returns jsonb
language sql stable set search_path = '' as $$
  select l.details || jsonb_build_object(
    'id',l.id,'seller',l.seller_id,'batchId',l.batch_id,'name',l.product_name,'cat',l.category,
    'linked',l.food_id is not null,'total',l.total,'withdrawn',l.withdrawn,'removedQty',l.removed_qty,
    'price',l.price_sen::numeric / 100,'orig',l.original_sen::numeric / 100,
    'expiry',l.expiry,'expiryType',l.date_type,'pickupUntil',l.pickup_until,
    'pickFrom',to_char(l.opens_at,'HH24:MI'),'pickTo',to_char(l.closes_at,'HH24:MI'),
    'status',l.status,'moved',l.moved,'postedAt',freshsave_private.epoch(l.posted_at),
    'units',jsonb_build_object('total',l.total,'withdrawn',l.withdrawn,'held',g.held,'handed',g.handed,'avail',g.available)
  ) from freshsave_private.ledger(l) g
$$;

create or replace function freshsave_private.inventory_page(
  actor uuid, options jsonb, skip integer, page_size integer
) returns jsonb
language sql stable set search_path = '' as $$
  with owned as materialized (
    select i.*, details->>'status' as item_status,
      expiry - freshsave_private.shop_day(now()) as days_left
    from public.inventory i
    where i.owner = actor and (quantity>0 or details->>'status'<>'active')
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

create or replace function public.freshsave_seller_command(action text, input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  person public.profiles;
  area record;
  saved jsonb;
  src uuid; i public.inventory; prior public.listings; change integer;
  request uuid := (input->>'publishId')::uuid;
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
    update public.stores set pin=nullif(input->'pin','null'::jsonb) where id=actor;
    return null;
  end if;

  if not exists (select 1 from public.stores where id = actor) then
    perform freshsave_private.fail('Set up your public pickup location first.', 'FS002');
  end if;
  if action = 'offerBatch' then
    if input->>'batchId' is not null then
      perform freshsave_private.fail('Create a listing from Sell food.', 'FS002');
    end if;
    if input->>'id' is null then
      if request is not null then
        perform pg_advisory_xact_lock(hashtextextended(actor::text||request::text,0));
        select to_jsonb(id) into saved from public.listings where seller_id=actor and publish_id=request;
        if found then return saved; end if;
      end if;
      src := (input->>'sourceId')::uuid;
    else
      select food_id into src from public.listings where seller_id=actor and id=(input->>'id')::uuid;
    end if;
    if src is not null then
      select * into i from public.inventory where id=src and owner=actor for update;
      if not found then perform freshsave_private.fail('Check the item in My food.', 'FS003'); end if;
      select * into prior from public.listings where id=(input->>'id')::uuid and seller_id=actor;
      change := (input->>'qty')::integer-coalesce(prior.total,0);
      if prior.id is not null and (prior.product_name is distinct from input->>'name'
        or prior.category is distinct from input->>'cat' or prior.expiry is distinct from (input->>'expiry')::date
        or prior.date_type::text is distinct from input->>'expiryType') then
        perform freshsave_private.fail('Check the item in My food.', 'FS003');
      end if;
      if change<>0 and (i.details->>'status' <> 'active' or i.details->>'name' is distinct from input->>'name'
        or i.details->>'cat' is distinct from input->>'cat' or i.expiry is distinct from (input->>'expiry')::date
        or i.date_type::text is distinct from input->>'expiryType') then
        perform freshsave_private.fail('Check the item in My food.', 'FS003');
      end if;
      if i.quantity<change then perform freshsave_private.fail('Not enough left in My food.','FS004','qty'); end if;
      update public.inventory set quantity=quantity-change where id=src;
    end if;
    saved := freshsave_private.offer_batch(input, actor);
    if input->>'id' is null then
      update public.listings set food_id=src,publish_id=request where id=(saved#>>'{}')::uuid;
    end if;
    if input->>'id' is null and ((input->>'setAside')::boolean is true or input->>'publishNow'='true' or src is not null) then
      perform freshsave_private.manage_listing('moveListing', jsonb_build_object('id', saved), actor);
    end if;
    return saved;
  elsif action in ('moveListing', 'closeListing') then
    perform 1 from public.inventory where owner=actor and id=(select food_id from public.listings where id=(input->>'id')::uuid and seller_id=actor) for update;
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

create or replace function freshsave_private.offer_batch(input jsonb, actor uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  row_id uuid := (input->>'id')::uuid;
  batch_key uuid := (input->>'batchId')::uuid;
  b public.batches;
  current_listing public.listings;
  product text := trim(input->>'name');
  cat text := input->>'cat';
  description text := trim(input->>'desc');
  instructions text := trim(input->>'instr');
  pack text := input->>'pack';
  printed date := (input->>'expiry')::date;
  date_kind public.printed_date_type := (input->>'expiryType')::public.printed_date_type;
  stop_day date := (input->>'pickupUntil')::date;
  start_hour time := (input->>'pickFrom')::time;
  stop_hour time := (input->>'pickTo')::time;
  qty integer := (input->>'qty')::integer;
  price integer := round((input->>'price')::numeric * 100);
  original integer := round((input->>'orig')::numeric * 100);
  images jsonb := coalesce(input->'photos', '[]');
  file text;
  has_holds boolean := false;
  g record;
  cap integer;
  fields jsonb;
begin
  if row_id is not null then
    select * into current_listing from public.listings where id = row_id and seller_id = actor;
    if not found then perform freshsave_private.fail('This listing is unavailable for your account.', 'FS002'); end if;
    batch_key := current_listing.batch_id;
  end if;
  if batch_key is not null then
    select * into b from public.batches where id = batch_key and owner = actor for update;
    if not found then perform freshsave_private.fail('This batch is unavailable for your account.', 'FS002'); end if;
  end if;
  if row_id is not null then
    select * into current_listing from public.listings where id = row_id for update;
    if current_listing.status not in ('active', 'pending') then perform freshsave_private.fail('This listing is already closed.', 'FS003'); end if;
    perform freshsave_private.expire_listing(row_id, clock_timestamp());
    select * into g from freshsave_private.ledger(current_listing);
    has_holds := g.held > 0;
    if has_holds then
      product := current_listing.product_name; cat := current_listing.category; printed := current_listing.expiry; date_kind := current_listing.date_type;
      pack := current_listing.details->>'pack';
    end if;
    if qty < g.held + g.handed + current_listing.withdrawn then
      perform freshsave_private.fail('At least ' || (g.held + g.handed + current_listing.withdrawn) || ' units are already accounted for.', 'FS004', 'qty');
    end if;
    if qty > current_listing.total and (input->>'countedExtra')::boolean is not true then
      perform freshsave_private.fail('Confirm you counted and set aside the extra units.');
    end if;
  elsif batch_key is not null then
    if b.verification <> 'unverified' then perform freshsave_private.fail('This batch was already counted.', 'FS003'); end if;
    product := b.details->>'name'; cat := b.details->>'cat'; printed := b.expiry; date_kind := b.date_type;
  end if;
  if qty is null or qty < 1 then perform freshsave_private.fail('Enter a whole number of at least 1.', 'FS001', 'qty'); end if;
  if batch_key is not null then
    cap := b.quantity - freshsave_private.batch_allocated(b.id, row_id);
    if row_id is not null then cap := cap + g.handed + current_listing.withdrawn; end if;
    if qty > cap then perform freshsave_private.fail('At most ' || cap || ' units can be offered from this batch.', 'FS004', 'qty'); end if;
  end if;
  if coalesce(length(product), 0) < 3 or cat is null or cat not in ('pantry','bakery','drinks') then
    perform freshsave_private.fail('Enter the product and choose an eligible category.');
  end if;
  if pack is null or pack not in ('sealed','bakery') or (input->>'c1')::boolean is not true
    or (input->>'c2')::boolean is not true or (input->>'publishNow' is distinct from 'true' and (input->>'c3')::boolean is not true) then
    perform freshsave_private.fail('Only eligible sealed, ambient food with all declarations can be listed.', 'FS001', 'pack');
  end if;
  if printed is null or date_kind is null or stop_day is null or stop_day < freshsave_private.shop_day(now())
    or stop_day > freshsave_private.last_pickup(printed, date_kind) then
    perform freshsave_private.fail('Choose a collection day within the printed-date rule.', 'FS001', 'pickupUntil');
  end if;
  if start_hour is null or stop_hour is null or stop_hour <= start_hour
    or freshsave_private.shop_time(stop_day, stop_hour) < now() + interval '30 minutes' then
    perform freshsave_private.fail('Choose valid opening and closing times with at least 30 minutes to reserve.', 'FS001', 'pickTo');
  end if;
  if price is null or original is null or price <= 0 or price >= original then
    perform freshsave_private.fail('Rescue price must be lower than the original price.', 'FS001', 'price');
  end if;
  if coalesce(instructions, '') = '' then perform freshsave_private.fail('Add pickup instructions for buyers.', 'FS001', 'instr'); end if;
  if coalesce(length(description), 0) < 10 then
    if input->>'batchId' is null then perform freshsave_private.fail('Add a short description.', 'FS001', 'desc'); end if;
    description := product || ', counted on the shelf before listing.';
  end if;
  if jsonb_typeof(images) <> 'array' then
    perform freshsave_private.fail('Choose up to four product photos.', 'FS001', 'photos');
  end if;
  if jsonb_array_length(images) = 0 and
    (row_id is null or jsonb_array_length(coalesce(current_listing.details->'photos', '[]')) > 0) then
    perform freshsave_private.fail('Add at least one product photo.', 'FS001', 'photos');
  end if;
  if jsonb_array_length(images) > 4 then
    perform freshsave_private.fail('Choose up to four product photos.', 'FS001', 'photos');
  end if;
  for file in select jsonb_array_elements_text(images) loop
    if file is null then perform freshsave_private.fail('Choose a valid product photo.', 'FS001', 'photos'); end if;
    perform freshsave_private.verify_photo(file, actor);
  end loop;
  fields := jsonb_build_object('kind', coalesce(b.details->>'kind', freshsave_private.kind(cat)), 'pack', pack,
    'desc', description, 'instr', instructions, 'photos', images, 'declared', true);
  if row_id is not null then
    update public.listings set product_name = product, category = cat, total = qty, price_sen = price, original_sen = original,
      expiry = printed, date_type = date_kind, pickup_until = stop_day, opens_at = start_hour, closes_at = stop_hour, details = fields where id = row_id;
    if not has_holds and g.handed = 0 and not exists (select 1 from public.listings where batch_id = batch_key and id <> row_id) then
      update public.batches set expiry = printed, date_type = date_kind,
        details = details || jsonb_build_object('name', product, 'cat', cat) where id = batch_key;
    end if;
  else
    if batch_key is null then
      insert into public.batches(owner, quantity, expiry, date_type, recorded, details)
      values (actor, qty, printed, date_kind, freshsave_private.shop_day(now()), jsonb_build_object(
        'name',product,'cat',cat,'kind',fields->>'kind','photo',images->>0,'history','[]'::jsonb,'source','direct'))
      returning id into batch_key;
    end if;
    insert into public.listings(batch_id, seller_id, product_name, category, total, price_sen, original_sen, expiry,
      date_type, pickup_until, opens_at, closes_at, details)
    values (batch_key, actor, product, cat, qty, price, original, printed, date_kind, stop_day, start_hour, stop_hour, fields)
    returning id into row_id;
    update public.batches set verification = 'listed', counted = qty, verified_at = now() where id = batch_key;
  end if;
  update public.stores set default_instructions = instructions where id = actor;
  perform freshsave_private.activity(actor, 'basket', 'Saved listing ' || product);
  return to_jsonb(row_id);
exception
  when unique_violation then perform freshsave_private.fail('You already have a live listing of this product with this date.', 'FS003', 'expiry'); return null;
end;
$$;

create or replace function freshsave_private.reservation_command(action text, input jsonb, actor uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  l public.listings;
  r public.reservations;
  s public.stores;
  request_key uuid;
  record_id uuid := (input->>'id')::uuid;
  count_requested integer;
  capacity integer;
  at_time timestamptz;
  pickup_by timestamptz;
  response_deadline timestamptz;
  handover_code text;
  other uuid;
  actor_label text;
  notice text;
begin
  if action = 'reserveListing' then
    request_key := (input->>'requestId')::uuid;
    count_requested := (input->>'qty')::integer;
    if request_key is null or count_requested is null or count_requested < 1 then
      perform freshsave_private.fail('Choose a quantity of at least 1.');
    end if;
    perform pg_advisory_xact_lock(hashtextextended(actor::text || request_key::text, 0));
    select * into r from public.reservations where buyer_id = actor and request_id = request_key;
    if found then
      if r.listing_id <> record_id or r.quantity <> count_requested then
        perform freshsave_private.fail('This request ID already belongs to a different reservation.');
      end if;
      return to_jsonb(r.id);
    end if;
    select * into l from public.listings where id = record_id;
    if not found or l.seller_id = actor or l.status <> 'active' or not l.moved then
      perform freshsave_private.fail('This listing is unavailable for your account.', 'FS002');
    end if;
  else
    select * into r from public.reservations where id = record_id and actor in (buyer_id, seller_id);
    if not found or (action in ('acceptReservation', 'declineReservation', 'completeHandover') and r.seller_id <> actor)
       or (action = 'disputeReservation' and r.buyer_id <> actor) then
      perform freshsave_private.fail('This action is unavailable for your account.', 'FS002');
    end if;
    select * into l from public.listings where id = r.listing_id;
  end if;

  perform 1 from public.batches where id = l.batch_id for update;
  select * into l from public.listings where id = l.id for update;
  at_time := clock_timestamp();
  perform freshsave_private.expire_listing(l.id, at_time);
  if action = 'reserveListing' then
    response_deadline := freshsave_private.seller_response_deadline(at_time, l.pickup_until, l.opens_at, l.closes_at);
    if l.status <> 'active' or not l.moved
       or response_deadline is null
       or freshsave_private.shop_day(at_time) > freshsave_private.last_pickup(l.expiry, l.date_type) then
      perform freshsave_private.fail('The collection window has ended or closes too soon to reserve.', 'FS005');
    end if;
    select available into capacity from freshsave_private.ledger(l);
    if capacity < count_requested then perform freshsave_private.fail('There are not enough units available.', 'FS004'); end if;
    select * into s from public.stores where id = l.seller_id for share;
    if input ? 'pickupAddress' and (input->>'pickupAddress' is distinct from s.address or nullif(input->'pickupPin','null'::jsonb) is distinct from s.pin)
    then perform freshsave_private.fail('Pickup changed. Refresh to review it.', 'FS003'); end if;
    insert into public.reservations(listing_id, buyer_id, seller_id, buyer_name, request_id, ref, quantity, terms, created_at, respond_by)
    select l.id, actor, l.seller_id, p.name, request_key, 'FS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
      count_requested, jsonb_build_object(
        'name', l.product_name, 'cat', l.category, 'kind', l.details->>'kind', 'price', l.price_sen::numeric / 100,
        'orig', l.original_sen::numeric / 100, 'expiry', l.expiry, 'expiryType', l.date_type, 'pack', l.details->>'pack',
        'instr', l.details->>'instr', 'sellerId', s.id, 'sellerName', s.name, 'sellerRole', 'retailer', 'sellerArea', s.address,'sellerPin',s.pin,
        'sellerHours', 'See agreed collection hours', 'batchId', l.batch_id,
        'window', jsonb_build_object('until', l.pickup_until, 'from', to_char(l.opens_at, 'HH24:MI'), 'to', to_char(l.closes_at, 'HH24:MI'))
      ), at_time, response_deadline
    from public.profiles p where p.id = actor returning * into r;
    perform freshsave_private.record_event(r, 'requested');
    perform freshsave_private.tell(r.seller_id, 'New reservation request', r.terms->>'name', r.id);
    perform freshsave_private.activity(actor, 'receipt', 'Requested ' || r.quantity || ' × ' || (r.terms->>'name'));
    return to_jsonb(r.id);
  end if;

  select * into r from public.reservations where id = record_id for update;
  actor_label := case when actor = r.seller_id then 'seller' else 'buyer' end;
  other := case when actor = r.seller_id then r.buyer_id else r.seller_id end;
  if r.status = 'expired' and action <> 'cancelReservation' then
    return jsonb_build_object('error', 'expired', 'message', 'This reservation has expired.');
  end if;
  case action
    when 'acceptReservation' then
      if r.status = 'confirmed' then return null; end if;
      if r.status <> 'pending' then perform freshsave_private.fail('This request is no longer pending.', 'FS003'); end if;
      pickup_by := freshsave_private.pickup_deadline(r.terms->'window', at_time);
      if pickup_by is null then perform freshsave_private.fail('There is no pickup window in the next 24 hours.', 'FS003'); end if;
      handover_code := lpad(((('x' || encode(extensions.gen_random_bytes(2), 'hex'))::bit(16)::integer % 9000) + 1000)::text, 4, '0');
      insert into freshsave_private.pickup_codes values (r.id, handover_code);
      update public.reservations set status = 'confirmed', confirmed_at = at_time, collect_by = pickup_by, decided_at = at_time where id = r.id;
      perform freshsave_private.record_event(r, 'confirmed');
      notice := 'Ready for pickup';
    when 'declineReservation' then
      if r.status = 'declined' then return null; end if;
      if r.status <> 'pending' then perform freshsave_private.fail('This request is no longer pending.', 'FS003'); end if;
      update public.reservations set status = 'declined', decided_at = at_time, decided_by = 'seller' where id = r.id;
      perform freshsave_private.record_event(r, 'declined', '{"by":"seller"}');
      notice := 'Reservation declined';
    when 'cancelReservation' then
      if r.status in ('cancelled', 'expired', 'declined') then return null; end if;
      if r.status not in ('confirmed', 'pending') then perform freshsave_private.fail('The handover was already recorded.', 'FS003'); end if;
      update public.reservations set status = 'cancelled', reason = left(input->>'reason', 300), decided_at = at_time, decided_by = actor_label where id = r.id;
      perform freshsave_private.record_event(r, 'cancelled', jsonb_build_object('by', actor_label));
      notice := 'Reservation cancelled';
    when 'completeHandover' then
      if r.status = 'completed' then return null; end if;
      if r.status <> 'confirmed' then perform freshsave_private.fail('Only a confirmed reservation can be handed over.', 'FS003'); end if;
      if (input->>'item')::boolean is not true or (input->>'paid')::boolean is not true then
        perform freshsave_private.fail('Tick both boxes to confirm the handover.');
      end if;
      if at_time < freshsave_private.shop_time(freshsave_private.shop_day(at_time), (r.terms->'window'->>'from')::time)
         or at_time > freshsave_private.shop_time(freshsave_private.shop_day(at_time), (r.terms->'window'->>'to')::time) then
        perform freshsave_private.fail('The shop is outside the agreed pickup hours.', 'FS003');
      end if;
      select code into handover_code from freshsave_private.pickup_codes where reservation_id = r.id;
      if handover_code is null or trim(input->>'code') is distinct from handover_code then
        perform freshsave_private.fail('That code doesn''t match this reservation.');
      end if;
      update public.reservations set status = 'completed', collected_at = at_time where id = r.id;
      perform freshsave_private.record_event(r, 'handover', '{"method":"code"}');
      perform freshsave_private.activity(actor, 'check2', 'Handover recorded: ' || r.quantity || ' × ' || (r.terms->>'name'));
      notice := 'Handover recorded';
    when 'disputeReservation' then
      if r.disputed_at is not null then return null; end if;
      if r.status <> 'completed' then perform freshsave_private.fail('There is no completed handover to dispute.', 'FS003'); end if;
      update public.reservations set disputed_at = at_time where id = r.id;
      perform freshsave_private.record_event(r, 'disputed', '{"by":"buyer"}');
      notice := 'Handover disputed';
    else perform freshsave_private.fail('Unknown reservation operation.');
  end case;
  perform freshsave_private.tell(other, notice, r.terms->>'name', r.id);
  return null;
end;
$$;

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
    into inventory from (select * from public.inventory where owner = actor and (quantity>0 or details->>'status'<>'active') order by expiry,id limit 100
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
        freshsave_private.distance_km(coalesce(options->'origin',
          case area_value when 'montkiara' then '[3.17,101.651]'::jsonb when 'damansara' then '[3.153,101.664]'::jsonb
          when 'ss2' then '[3.118,101.622]'::jsonb when 'cheras' then '[3.106,101.726]'::jsonb
          when 'subang' then '[3.049,101.581]'::jsonb else '[3.13,101.671]'::jsonb end),s.pin) as distance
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
      where nullif(options->>'distance','all') is null or distance <= (nullif(options->>'distance','all'))::numeric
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
        select count(*) into inventory_total from public.inventory where owner = actor and quantity>0 and details->>'status' = 'active';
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
    if i.quantity is distinct from (input->>'expectedQty')::integer and
      (input->>'expectedQty' is not null or exists(select 1 from public.listings where food_id=i.id)) then
      perform freshsave_private.fail('Quantity changed. Open the item again.', 'FS003','qty');
    end if;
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
