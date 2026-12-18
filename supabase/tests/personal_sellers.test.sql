begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('72000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'unified-seller@freshsave.test', now(), '{}', '{}'),
  ('72000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'unified-buyer@freshsave.test', now(), '{}', '{}');

insert into public.profiles (id, name, loc) values
  ('72000000-0000-4000-8000-000000000001', 'Test seller', 'bangsar'),
  ('72000000-0000-4000-8000-000000000002', 'Test buyer', 'bangsar');

insert into storage.objects (bucket_id, name)
values ('food-photos', '72000000-0000-4000-8000-000000000001/listing-fixture.jpg');

set local role authenticated;
set local "request.jwt.claim.sub" = '72000000-0000-4000-8000-000000000001';
select throws_ok($q$select public.freshsave_seller_command('offerBatch', '{}')$q$,
  'FS002', 'Set up your public pickup location first.', 'selling starts with a public pickup point');
select lives_ok($q$select public.freshsave_seller_command('sellerPickup',
  '{"name":"Fixture seller","address":"Community centre entrance, Bangsar"}')$q$,
  'a regular account can set up its pickup location');
select is(public.freshsave_view('login')->'session'->'store'->>'role', 'individual', 'selling uses the same account');
select throws_ok($q$select public.freshsave_seller_command('offerBatch', '{"batchId":"72000000-0000-4000-8000-000000000001"}')$q$,
  'FS002', 'Create a listing from Sell food.', 'legacy stock cannot be allocated again');

with draft as (
  select jsonb_build_object(
    'name','Unified Fixture Crackers','cat','pantry','desc','One unopened packet of crackers.',
    'instr','Meet at the main entrance.','pack','sealed','c1',true,'c2',true,'c3',true,'setAside',true,
    'expiry',(now() at time zone 'Asia/Kuala_Lumpur')::date+3,'expiryType','best-before',
    'pickupUntil',(now() at time zone 'Asia/Kuala_Lumpur')::date+2,'pickFrom','00:00','pickTo','23:59',
    'qty',1,'price',3,'orig',6,'photos',jsonb_build_array('72000000-0000-4000-8000-000000000001/listing-fixture.jpg')
  ) as value
)
select lives_ok(format('select public.freshsave_seller_command(''offerBatch'', %L)', value),
  'one request creates and publishes a confirmed listing') from draft;

select is((select status::text from public.listings where seller_id = auth.uid()), 'active',
  'buyers can see the listing immediately');
select is(jsonb_array_length(public.freshsave_view('dashboard')->'listings'), 1,
  'Today reads the seller’s own listings');
select is(public.freshsave_view('sell', jsonb_build_object('id', id))->'batches'->0->>'qty', '1',
  'the listing editor receives its stock ledger')
from public.listings where seller_id = auth.uid();

set local "request.jwt.claim.sub" = '72000000-0000-4000-8000-000000000002';
select lives_ok(format('select public.freshsave_command(''reserveListing'', %L)',
  jsonb_build_object('id',id,'qty',1,'requestId','72000000-0000-4000-8000-000000000004')),
  'another ordinary account can reserve the food')
from public.listings where seller_id = '72000000-0000-4000-8000-000000000001';

set local "request.jwt.claim.sub" = '72000000-0000-4000-8000-000000000001';
select lives_ok(format('select public.freshsave_command(''acceptReservation'', %L)', jsonb_build_object('id',id)),
  'the seller accepts the reservation')
from public.reservations where request_id = '72000000-0000-4000-8000-000000000004';

select is(public.freshsave_view('reservation', jsonb_build_object('id',id))->'reservations'->0->>'pin',
  null::text, 'the seller cannot see the pickup code')
from public.reservations where request_id = '72000000-0000-4000-8000-000000000004';

set local "request.jwt.claim.sub" = '72000000-0000-4000-8000-000000000002';
select set_config('freshsave.test_pickup_code',
  public.freshsave_view('reservation', jsonb_build_object('id',id))->'reservations'->0->>'pin', true) is not null as code_available
from public.reservations where request_id = '72000000-0000-4000-8000-000000000004';
select matches(current_setting('freshsave.test_pickup_code'), '^\d{4}$', 'buyer sees a four-digit code');

set local "request.jwt.claim.sub" = '72000000-0000-4000-8000-000000000001';
select lives_ok(format('select public.freshsave_command(''completeHandover'', %L)',
  jsonb_build_object('id',id,'code',current_setting('freshsave.test_pickup_code'),'item',true,'paid',true)),
  'the seller completes the code-checked handover')
from public.reservations where request_id = '72000000-0000-4000-8000-000000000004';

select is((select status::text from public.reservations where request_id = '72000000-0000-4000-8000-000000000004'),
  'completed', 'the handover is recorded');
select * from finish();
rollback;
