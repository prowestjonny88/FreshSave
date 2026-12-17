begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('72000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'personal-seller-fixture@freshsave.test', now(), '{}', '{}'),
  ('72000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'personal-buyer-fixture@freshsave.test', now(), '{}', '{}'),
  ('72000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'retailer-application-fixture@freshsave.test', null, '{}',
   '{"freshsave_profile":{"name":"Store contact","loc":"bangsar"},"freshsave_retailer_application":{"store":"Fixture Pantry","address":"100 Test Road, Bangsar"}}');

insert into public.profiles (id, role, name, loc) values
  ('72000000-0000-4000-8000-000000000001','individual','Private buyer name','bangsar'),
  ('72000000-0000-4000-8000-000000000002','individual','Test purchaser','bangsar'),
  ('72000000-0000-4000-8000-000000000003','individual','Store contact','bangsar');

select is((select count(*) from freshsave_private.retailer_applications where user_id = '72000000-0000-4000-8000-000000000003'),
  0::bigint, 'an unconfirmed email does not submit a store application');
update auth.users set email_confirmed_at = now() where id = '72000000-0000-4000-8000-000000000003';
select is((select store_name from freshsave_private.retailer_applications where user_id = '72000000-0000-4000-8000-000000000003'),
  'Fixture Pantry', 'email confirmation records the store application');
select is((select role::text from public.profiles where id = '72000000-0000-4000-8000-000000000003'),
  'individual', 'an application leaves retailer access pending review');
select ok(not has_function_privilege('authenticated', 'public.freshsave_approve_retailer(uuid)', 'execute'),
  'a signed-in applicant cannot approve a retailer application');

insert into storage.objects (bucket_id, name)
values ('food-photos', '72000000-0000-4000-8000-000000000001/personal-listing-fixture.jpg');

set local role authenticated;
set local "request.jwt.claim.sub" = '72000000-0000-4000-8000-000000000001';
select throws_ok($q$select public.freshsave_seller_command('offerBatch', '{}')$q$,
  'FS002', 'Set up your public pickup location first.', 'selling starts with public pickup setup');
select lives_ok($q$select public.freshsave_seller_command('sellerPickup', '{"name":"Fixture Community Seller","address":"Community centre entrance, Bangsar"}')$q$,
  'a personal account can set up a seller name and pickup location');
select is(public.freshsave_view('login')->'session'->'store'->>'role', 'individual', 'the seller still has a personal account');
select throws_ok($q$select public.freshsave_seller_command('offerBatch', '{"batchId":"72000000-0000-4000-8000-000000000001"}')$q$,
  'FS002', 'Counting and listing from store stock requires a retailer account.', 'personal accounts do not gain retailer stock tools');

with draft as (
  select jsonb_build_object(
    'name','Personal Seller Fixture Crackers','cat','pantry','desc','One unopened packet of crackers.',
    'instr','Meet at the main entrance.','pack','sealed','c1',true,'c2',true,'c3',true,
    'expiry',(now() at time zone 'Asia/Kuala_Lumpur')::date+3,'expiryType','best-before',
    'pickupUntil',(now() at time zone 'Asia/Kuala_Lumpur')::date+2,'pickFrom','00:00','pickTo','23:59',
    'qty',1,'price',3,'orig',6,'photos',jsonb_build_array('72000000-0000-4000-8000-000000000001/personal-listing-fixture.jpg')
  ) as value
)
select lives_ok(format('select public.freshsave_seller_command(''offerBatch'', %L)', value),
  'a personal seller can create a direct listing with the existing photo and date rules') from draft;

select lives_ok(format('select public.freshsave_seller_command(''moveListing'', %L)', jsonb_build_object('id',id)),
  'a personal seller can confirm the listed units for pickup')
from public.listings where seller_id = '72000000-0000-4000-8000-000000000001';

set local "request.jwt.claim.sub" = '72000000-0000-4000-8000-000000000002';
select lives_ok(format('select public.freshsave_command(''reserveListing'', %L)',
  jsonb_build_object('id',id,'qty',1,'requestId','72000000-0000-4000-8000-000000000004')),
  'another buyer can reserve the personal seller listing')
from public.listings where seller_id = '72000000-0000-4000-8000-000000000001';
select is((select terms->>'sellerRole' from public.reservations where request_id = '72000000-0000-4000-8000-000000000004'),
  'individual', 'booked terms preserve the seller role');

reset role;
set local "request.jwt.claim.sub" = '';
select public.freshsave_approve_retailer('72000000-0000-4000-8000-000000000003');
select is((select role::text from public.profiles where id = '72000000-0000-4000-8000-000000000003'),
  'retailer', 'operator approval grants retailer tools');

select * from finish();
rollback;
