-- SULAM 2: simplify selling and permanently remove settled records without losing reservations.
alter table public.reservations alter column listing_id drop not null;
alter table public.reservations add column deleted_listing_id uuid,
  add constraint reservation_listing_reference check (
    (listing_id is not null and deleted_listing_id is null) or
    (listing_id is null and deleted_listing_id is not null and status not in ('pending','confirmed'))
  );

-- Preserve the idempotency key without retaining the deleted listing.
create table freshsave_private.deleted_listing_requests (
  seller_id uuid not null references public.profiles(id) on delete cascade,
  publish_id uuid not null,
  primary key (seller_id, publish_id)
);
revoke all on freshsave_private.deleted_listing_requests from public, anon, authenticated;

create function freshsave_private.valid_gtin(value text) returns boolean
language sql immutable strict set search_path='' as $$
  select case when value ~ '^([0-9]{8}|[0-9]{12}|[0-9]{13}|[0-9]{14})$'
    then (select sum(substr(value,n,1)::integer * case when (length(value)-n)%2=0 then 1 else 3 end)%10=0
          from generate_series(1,length(value)) n)
    else false end
$$;

create function freshsave_private.delete_seller_listing(target uuid, actor uuid) returns void
language plpgsql set search_path='' as $$
declare l public.listings; g record; original_batch uuid; original_food uuid;
begin
  select batch_id,food_id into original_batch,original_food from public.listings where id=target and seller_id=actor;
  if not found then perform freshsave_private.fail('This listing is unavailable for your account.','FS002'); end if;
  -- Match linked-stock write lock order.
  if original_food is not null then perform 1 from public.inventory where id=original_food for update; end if;
  perform 1 from public.batches where id=original_batch for update;
  select * into l from public.listings where id=target and seller_id=actor for update;
  if not found then perform freshsave_private.fail('This listing is unavailable for your account.','FS002'); end if;
  perform freshsave_private.expire_listing(l.id,clock_timestamp());
  select * into g from freshsave_private.ledger(l);
  if g.held<>0 or (l.status<>'closed' and (g.available<>0 or l.status<>'active')) then
    perform freshsave_private.fail('Only completed or closed listings can be deleted.','FS003');
  end if;
  if l.status<>'closed' then
    -- Fully completed listing: settle its linked return (zero unsold units).
    perform freshsave_private.manage_listing('closeListing',jsonb_build_object('id',l.id),actor);
  end if;
  -- Preserve used stock in the legacy batch ledger even after deleting the listing row.
  update public.batches set transferred_quantity=transferred_quantity+g.handed+l.removed_qty where id=l.batch_id;
  update public.reservations set deleted_listing_id=l.id,listing_id=null where listing_id=l.id;
  if l.publish_id is not null then
    insert into freshsave_private.deleted_listing_requests values(actor,l.publish_id) on conflict do nothing;
  end if;
  delete from public.listings where id=l.id;
end
$$;
revoke all on function freshsave_private.delete_seller_listing(uuid,uuid), freshsave_private.valid_gtin(text) from public,anon,authenticated;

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
    if input->>'barcode' is not null and not freshsave_private.valid_gtin(input->>'barcode') then
      perform freshsave_private.fail('That barcode’s check digit doesn’t match.');
    end if;
    if input->>'id' is null then
      if request is not null then
        perform pg_advisory_xact_lock(hashtextextended(actor::text||request::text,0));
        if exists(select 1 from freshsave_private.deleted_listing_requests where seller_id=actor and publish_id=request) then
          perform freshsave_private.fail('This listing was deleted.','FS003');
        end if;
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
      if i.details->>'barcode' is not null and input->>'barcode' is not null and
         i.details->>'barcode'<>input->>'barcode' then
        perform freshsave_private.fail('Check the barcode in My food.','FS003');
      end if;
      update public.inventory set quantity=quantity-change,details=details ||
        jsonb_strip_nulls(jsonb_build_object('barcode',input->>'barcode')) where id=src;
    end if;
    saved := freshsave_private.offer_batch(input, actor);
    if input->>'id' is null then
      update public.listings set food_id=src,publish_id=request where id=(saved#>>'{}')::uuid;
    end if;
    if input->>'id' is null and ((input->>'setAside')::boolean is true or input->>'publishNow'='true' or src is not null) then
      perform freshsave_private.manage_listing('moveListing', jsonb_build_object('id', saved), actor);
    end if;
    return saved;
  elsif action = 'deleteListing' then
    perform freshsave_private.delete_seller_listing((input->>'id')::uuid,actor);
    return null;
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
  if coalesce(length(description), 0) < 3 then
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
    'desc', description, 'instr', instructions, 'photos', images, 'declared', true)
    || jsonb_strip_nulls(jsonb_build_object('barcode',coalesce(input->>'barcode',current_listing.details->>'barcode')));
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
  shown_deadline timestamptz;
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
      if coalesce(r.listing_id,r.deleted_listing_id) is distinct from record_id or r.quantity <> count_requested then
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
    if l.id is null or l.status <> 'active' or not l.moved
       or response_deadline is null
       or freshsave_private.shop_day(at_time) > freshsave_private.last_pickup(l.expiry, l.date_type) then
      perform freshsave_private.fail('The collection window has ended or closes too soon to reserve.', 'FS005');
    end if;
    select available into capacity from freshsave_private.ledger(l);
    if capacity < count_requested then perform freshsave_private.fail('There are not enough units available.', 'FS004'); end if;
    select * into s from public.stores where id = l.seller_id for share;
    if input ? 'pickupAddress' and (input->>'pickupAddress' is distinct from s.address or nullif(input->'pickupPin','null'::jsonb) is distinct from s.pin)
    then perform freshsave_private.fail('Pickup changed. Refresh to review it.', 'FS003'); end if;
    if input->>'respondBy' is not null then
      shown_deadline := to_timestamp((input->>'respondBy')::double precision/1000);
      if shown_deadline<>date_trunc('minute',shown_deadline) or shown_deadline<=at_time
        or shown_deadline>response_deadline or response_deadline-shown_deadline>=interval '2 minutes' then
        perform freshsave_private.fail('Reservation deadline changed. Close and try again.','FS003');
      end if;
      response_deadline := shown_deadline;
    end if;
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

create or replace function freshsave_private.reservation_json(r public.reservations, viewer uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',r.id,'listingId',coalesce(r.listing_id,r.deleted_listing_id),'buyerId',r.buyer_id,'buyerName',r.buyer_name,'qty',r.quantity,
    'ref',r.ref,'status',r.status,'terms',r.terms,'createdAt',freshsave_private.epoch(r.created_at),
    'respondBy',freshsave_private.epoch(r.respond_by),'confirmedAt',freshsave_private.epoch(r.confirmed_at),
    'collectBy',freshsave_private.epoch(r.collect_by),'collectedAt',freshsave_private.epoch(r.collected_at),
    'decidedAt',freshsave_private.epoch(r.decided_at),'reason',r.reason,'by',r.decided_by,'sample',r.is_sample,
    'handover',case when r.status = 'completed' then '{"method":"code"}'::jsonb end,
    'disputed',case when r.disputed_at is not null then jsonb_build_object('at',freshsave_private.epoch(r.disputed_at),'by','buyer') end,
    'pin',case when r.buyer_id = viewer and r.status = 'confirmed' then (select code from freshsave_private.pickup_codes where reservation_id = r.id) end,
    'events',coalesce((select jsonb_agg(e.detail || jsonb_build_object('type',e.event,'at',freshsave_private.epoch(e.occurred_at)) order by e.id)
      from public.reservation_events e where e.reservation_id = r.id),'[]')
  ))
$$;

create or replace function freshsave_private.inventory_command(action text, input jsonb, actor uuid) returns void
language plpgsql set search_path = '' as $$
declare
  item public.inventory;
  qty integer := (input->>'qty')::integer;
  use_type text := input->>'type';
  history jsonb;
  previous jsonb;
  linked record;
begin
  select * into item from public.inventory where id = (input->>'id')::uuid and owner = actor for update;
  if not found then perform freshsave_private.fail('This item is unavailable for your account.', 'FS002'); end if;
  history := coalesce(item.details->'log', '[]');
  if action = 'deleteFood' then
    if item.quantity<>0 or item.details->>'status' not in ('consumed','discarded') then
      perform freshsave_private.fail('Only used or discarded food can be deleted.','FS003');
    end if;
    if exists(select 1 from public.listings l cross join lateral freshsave_private.ledger(l) g
      where l.food_id=item.id and l.returned_at is null and
        (l.status='pending' or g.held>0 or g.available>0 or l.withdrawn>0)) then
      perform freshsave_private.fail('Close the linked listing before deleting this food record.','FS003');
    end if;
    for linked in select id from public.listings where food_id=item.id and status='active'
      order by batch_id,id loop
      perform freshsave_private.manage_listing('closeListing',jsonb_build_object('id',linked.id),actor);
    end loop;
    update public.listings set food_id=null where food_id=item.id;
    delete from public.inventory where id = item.id;
  elsif action = 'undoFood' then
    previous := history->-1;
    if previous->>'type' = 'discarded' then
      perform freshsave_private.fail('A confirmed discard can’t be undone.');
    end if;
    if previous is not null then
      update public.inventory set quantity = quantity + (previous->>'n')::integer,
        details = (details - 'closedAt') || jsonb_build_object('log', history - (jsonb_array_length(history) - 1), 'status', 'active') where id = item.id;
      perform freshsave_private.activity(actor, 'undo', 'Restored ' || (item.details->>'name'));
    end if;
  elsif action = 'useFood' then
    if qty is null or qty < 1 or qty > item.quantity or use_type is null or use_type not in ('consumed','discarded') then
      perform freshsave_private.fail('Choose a quantity that is still available.');
    end if;
    update public.inventory set quantity = quantity - qty,
      details = details || jsonb_build_object('log', history || jsonb_build_array(
        jsonb_build_object('n',qty,'type',use_type,'at',freshsave_private.epoch(now()))))
        || case when quantity = qty then jsonb_build_object('status',use_type,'closedAt',freshsave_private.epoch(now())) else '{}'::jsonb end
      where id = item.id;
    perform freshsave_private.activity(actor, 'check', 'Marked ' || qty || ' × ' || (item.details->>'name') || ' as ' || use_type);
  end if;
end;
$$;
