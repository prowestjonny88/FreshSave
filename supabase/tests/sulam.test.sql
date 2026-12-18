begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);
select ok(not has_column_privilege('authenticated','public.listings','food_id','SELECT'),'private food link');
select ok(not has_column_privilege('authenticated','public.listings','publish_id','SELECT'),'private publish token');

insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('72000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'unified-seller@freshsave.test', now(), '{}', '{}'),
  ('72000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'unified-buyer@freshsave.test', now(), '{}', '{}');

insert into public.profiles (id, name, loc) values
  ('72000000-0000-4000-8000-000000000001', 'Test seller', 'bangsar'),
  ('72000000-0000-4000-8000-000000000002', 'Test buyer', 'bangsar');

insert into storage.objects (bucket_id, name)
values ('food-photos', '72000000-0000-4000-8000-000000000001/listing-fixture.jpg');


insert into public.inventory(id,owner,quantity,expiry,date_type,purchased,details)
values('72000000-0000-4000-8000-000000000008','72000000-0000-4000-8000-000000000001',5,
(now() at time zone 'Asia/Kuala_Lumpur')::date+3,'best-before',current_date,
'{"status":"active","name":"Unified Fixture Crackers","cat":"pantry","initial":5,"log":[]}');
select ok(freshsave_private.distance_km('[3,101]','[3,101.01]') between 1 and 1.2,'GPS distance');
set local role authenticated;
set local "request.jwt.claim.sub" = '72000000-0000-4000-8000-000000000001';
select public.freshsave_seller_command('sellerPickup','{"name":"Fixture seller","address":"Community centre entrance, Bangsar","pin":[3,101]}');
select is(public.freshsave_view('login')->'session'->'store'->'pin','[3,101]'::jsonb,'saved pin');
create temp table draft as
  select jsonb_build_object(
    'name','Unified Fixture Crackers','cat','pantry','desc','One unopened packet of crackers.',
    'instr','Meet at the main entrance.','pack','sealed','c1',true,'c2',true,'publishNow',true,'sourceId','72000000-0000-4000-8000-000000000008','publishId','72000000-0000-4000-8000-000000000009',
    'expiry',(now() at time zone 'Asia/Kuala_Lumpur')::date+3,'expiryType','best-before',
    'pickupUntil',(now() at time zone 'Asia/Kuala_Lumpur')::date+2,'pickFrom','00:00','pickTo','23:59',
    'qty',2,'price',3,'orig',6,'photos',jsonb_build_array('72000000-0000-4000-8000-000000000001/listing-fixture.jpg')

  ) as value;
select public.freshsave_seller_command('offerBatch',value) from draft;
select public.freshsave_seller_command('offerBatch',value) from draft;
select is((select quantity from inventory where owner=auth.uid()),3,'debit once');
select is((select count(*) from listings where seller_id=auth.uid()),1::bigint,'one offer');
select is((select status::text from listings where seller_id=auth.uid()),'active','live');
select public.freshsave_seller_command('offerBatch',value||jsonb_build_object('id',id,'qty',1)) from draft,listings where seller_id=auth.uid();
select is((select quantity from inventory where owner=auth.uid()),4,'edit returns difference');
reset role;
update listings set details=details-'photos' where seller_id='72000000-0000-4000-8000-000000000001';
select is((select freshsave_private.listing_json(l)->'photos' from listings l where seller_id='72000000-0000-4000-8000-000000000001'),'[]'::jsonb,'legacy offers without photos remain readable');
update listings set pickup_until=current_date-1 where seller_id='72000000-0000-4000-8000-000000000001';
select freshsave_private.close_due_food();
select freshsave_private.close_due_food();
select is((select quantity from inventory where id='72000000-0000-4000-8000-000000000008'),5,'return once');
select is((select status::text from listings where seller_id='72000000-0000-4000-8000-000000000001'),'closed','auto closed');
select ok((select returned_at is not null from listings where seller_id='72000000-0000-4000-8000-000000000001'),'return recorded');
select * from finish();
rollback;
