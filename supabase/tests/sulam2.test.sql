begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

insert into auth.users (id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
values ('73000000-0000-4000-8000-000000000001','authenticated','authenticated','sulam2-seller@freshsave.test',now(),'{}','{}'),
       ('73000000-0000-4000-8000-000000000002','authenticated','authenticated','sulam2-buyer@freshsave.test',now(),'{}','{}');
insert into public.profiles(id,name,loc) values
 ('73000000-0000-4000-8000-000000000001','SULAM 2 seller','bangsar'),
 ('73000000-0000-4000-8000-000000000002','SULAM 2 buyer','bangsar');
insert into storage.objects(bucket_id,name) values
 ('food-photos','73000000-0000-4000-8000-000000000001/fixture.jpg');
insert into public.inventory(id,owner,quantity,expiry,date_type,purchased,details)
values ('73000000-0000-4000-8000-000000000008','73000000-0000-4000-8000-000000000001',3,
  freshsave_private.shop_day(now())+3,'best-before',current_date,
  '{"name":"SULAM oat pack","cat":"pantry","initial":3,"status":"active","log":[]}');

create temp table fixture (draft jsonb, listing uuid, reservation uuid, code text, deadline timestamptz, late_reservation uuid, late_code text);
insert into fixture(draft) select jsonb_build_object(
 'name','SULAM oat pack','cat','pantry','desc','Oat','instr','Main entrance','pack','sealed',
 'c1',true,'c2',true,'publishNow',true,'sourceId','73000000-0000-4000-8000-000000000008',
 'publishId','73000000-0000-4000-8000-000000000009','barcode','2603210543169',
 'expiry',freshsave_private.shop_day(now())+3,'expiryType','best-before',
 'pickupUntil',freshsave_private.shop_day(now())+2,'pickFrom','00:00','pickTo','23:59',
 'qty',2,'price',3,'orig',6,'photos',jsonb_build_array('73000000-0000-4000-8000-000000000001/fixture.jpg'));
grant all on fixture to authenticated;
set local role authenticated;
set local "request.jwt.claim.sub" = '73000000-0000-4000-8000-000000000001';
select lives_ok($q$select public.freshsave_seller_command('sellerPickup','{"name":"Seller","address":"Main entrance, Bangsar, Kuala Lumpur","pin":[3.12,101.66]}')$q$,'save address with geocoded coordinates');
select throws_ok(format('select public.freshsave_seller_command(''offerBatch'',%L)',draft||'{"desc":"xx"}'::jsonb),
 'FS001','Add a short description.','two characters rejected') from fixture;
update fixture set listing=(public.freshsave_seller_command('offerBatch',draft)#>>'{}')::uuid;
select ok((select listing is not null from fixture),'three-character description published');
select is((select details->>'barcode' from inventory where id='73000000-0000-4000-8000-000000000008'),'2603210543169','barcode persists in linked inventory');
select is((select details->>'barcode' from listings where id=(select listing from fixture)),'2603210543169','barcode persists in listing');
select throws_ok(format('select public.freshsave_seller_command(''deleteListing'',%L)',jsonb_build_object('id',listing)),
 'FS003','Only completed or closed listings can be deleted.','live listing cannot be deleted') from fixture;
select public.freshsave_command('useFood','{"id":"73000000-0000-4000-8000-000000000008","type":"consumed","qty":1}');
select throws_ok($q$select public.freshsave_command('deleteFood','{"id":"73000000-0000-4000-8000-000000000008"}')$q$,
 'FS003','Close the linked listing before deleting this food record.','unsettled stock blocks deletion');
set local "request.jwt.claim.sub" = '73000000-0000-4000-8000-000000000002';
update fixture set late_reservation=(public.freshsave_command('reserveListing',jsonb_build_object(
 'id',listing,'qty',1,'requestId','73000000-0000-4000-8000-000000000011'))#>>'{}')::uuid;
set local "request.jwt.claim.sub" = '73000000-0000-4000-8000-000000000001';
select public.freshsave_command('acceptReservation',jsonb_build_object('id',late_reservation)) from fixture;
reset role;
update fixture set late_code=(select code from freshsave_private.pickup_codes where reservation_id=fixture.late_reservation);
update reservations set collect_by=now()-interval '1 minute' where id=(select late_reservation from fixture);
set local role authenticated;
set local "request.jwt.claim.sub" = '73000000-0000-4000-8000-000000000001';
select is(public.freshsave_command('completeHandover',jsonb_build_object('id',late_reservation,'item',true,'paid',true,'code',late_code))->>'error',
 'expired','correct code cannot revive an expired reservation') from fixture;
select is((select status::text from reservations where id=(select late_reservation from fixture)),'expired','expired status preserved');
select is((select count(*) from reservation_events where reservation_id=(select late_reservation from fixture) and event='handover'),0::bigint,'no false handover');
reset role;
update fixture set deadline=date_trunc('minute',freshsave_private.seller_response_deadline(clock_timestamp(),
 (select pickup_until from listings where id=fixture.listing),'00:00','23:59'));
set local role authenticated;
set local "request.jwt.claim.sub" = '73000000-0000-4000-8000-000000000002';
update fixture set reservation=(public.freshsave_command('reserveListing',jsonb_build_object(
 'id',listing,'qty',2,'requestId','73000000-0000-4000-8000-000000000010','respondBy',extract(epoch from deadline)*1000))#>>'{}')::uuid;
select is((select respond_by from reservations where id=(select reservation from fixture)),(select deadline from fixture),'saved deadline matches displayed minute');
select public.freshsave_seller_command('sellerPickup','{"name":"Buyer who also sells","address":"Other pickup point, Bangsar"}');
select throws_ok(format('select public.freshsave_seller_command(''deleteListing'',%L)',jsonb_build_object('id',listing)),
 'FS002','This listing is unavailable for your account.','buyer cannot delete seller listing') from fixture;
set local "request.jwt.claim.sub" = '73000000-0000-4000-8000-000000000001';
select public.freshsave_command('acceptReservation',jsonb_build_object('id',reservation)) from fixture;
reset role;
-- Move the booked opening hours away from the current hour while preserving the valid collection deadline.
update reservations set terms=jsonb_set(terms,'{window,from}',to_jsonb(case when (now() at time zone 'Asia/Kuala_Lumpur')::time < '12:00'::time then '14:00' else '02:00' end),false)
 where id=(select reservation from fixture);
update reservations set terms=jsonb_set(terms,'{window,to}',to_jsonb(case when (now() at time zone 'Asia/Kuala_Lumpur')::time < '12:00'::time then '15:00' else '03:00' end),false)
 where id=(select reservation from fixture);
update fixture set code=(select code from freshsave_private.pickup_codes where reservation_id=fixture.reservation);
set local role authenticated;
set local "request.jwt.claim.sub" = '73000000-0000-4000-8000-000000000001';
select throws_ok(format('select public.freshsave_command(''completeHandover'',%L)',jsonb_build_object('id',reservation,'item',true,'paid',true,'code','bad')),
 'FS001','That code doesn''t match this reservation.','wrong code remains rejected') from fixture;
select lives_ok(format('select public.freshsave_command(''completeHandover'',%L)',jsonb_build_object('id',reservation,'item',true,'paid',true,'code',code)),
 'correct code completes outside hours before deadline') from fixture;
select is((select status::text from reservations where id=(select reservation from fixture)),'completed','handover persisted');
select lives_ok(format('select public.freshsave_seller_command(''deleteListing'',%L)',jsonb_build_object('id',listing)),
 'completed listing deleted') from fixture;
select is((select count(*) from listings where id=(select listing from fixture)),0::bigint,'listing row gone');
select is((public.freshsave_view('reservation',jsonb_build_object('id',(select reservation from fixture)))->'reservations'->0->>'listingId')::uuid,(select listing from fixture),'historical reference retained');
select throws_ok(format('select public.freshsave_seller_command(''offerBatch'',%L)',draft),
 'FS003','This listing was deleted.','replayed publication does not recreate deleted listing') from fixture;
select lives_ok($q$select public.freshsave_command('deleteFood','{"id":"73000000-0000-4000-8000-000000000008"}')$q$,'used food removed');
select is((select count(*) from inventory where id='73000000-0000-4000-8000-000000000008'),0::bigint,'food row gone');
set local "request.jwt.claim.sub" = '73000000-0000-4000-8000-000000000002';
select lives_ok(format('select public.freshsave_command(''disputeReservation'',%L)',jsonb_build_object('id',reservation)),
 'buyer can still report an issue after listing deletion') from fixture;
select * from finish();
rollback;
