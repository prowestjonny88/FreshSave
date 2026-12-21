begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

select ok(not has_function_privilege('anon','public.freshsave_pickup_whatsapp(uuid)','EXECUTE'), 'anonymous cannot read a pickup contact');
select ok(not has_function_privilege('anon','public.freshsave_save_pickup(jsonb)','EXECUTE'), 'anonymous cannot write a pickup contact');
select ok(not has_table_privilege('authenticated','freshsave_private.seller_pickup_contacts','SELECT'), 'authenticated accounts cannot list numbers');

create temp table whatsapp_booking (id uuid);
grant select,insert on whatsapp_booking to authenticated;
set local role authenticated;
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000002';
select lives_ok($q$select public.freshsave_save_pickup('{"name":"Test Pantry","address":"100 Local Test Lane, Bangsar","whatsappNumber":"60123456789"}')$q$, 'seller saves their own number');
select is(public.freshsave_pickup_whatsapp(), '60123456789', 'seller can edit the saved number');
select throws_ok($q$select public.freshsave_save_pickup('{"name":"Test Pantry","address":"100 Local Test Lane, Bangsar","whatsappNumber":"12"}')$q$,
  'FS001', 'Enter a valid WhatsApp number.', 'backend validates a direct request');
select is(public.freshsave_pickup_whatsapp(), '60123456789', 'invalid edit leaves original number in place');

set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000001';
insert into whatsapp_booking
select (public.freshsave_command('reserveListing',jsonb_build_object(
  'id','03000000-0000-4000-8000-000000000001','qty',1,'requestId',gen_random_uuid()))#>>'{}')::uuid;
select is(public.freshsave_pickup_whatsapp((select id from whatsapp_booking)), null::text, 'pending buyer does not receive the number');
select ok(strpos(public.freshsave_view('market')::text,'60123456789') = 0, 'marketplace response never carries the number');

set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000002';
select public.freshsave_command('acceptReservation',jsonb_build_object('id',(select id from whatsapp_booking)));
select is(public.freshsave_pickup_whatsapp((select id from whatsapp_booking)), null::text, 'seller cannot use the buyer lookup');
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000003';
select is(public.freshsave_pickup_whatsapp((select id from whatsapp_booking)), null::text, 'another buyer with the booking ID is denied');
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000001';
select is(public.freshsave_pickup_whatsapp((select id from whatsapp_booking)), '60123456789', 'confirmed buyer can retrieve the number');
select is(public.freshsave_pickup_whatsapp(), null::text, 'buyer without a seller contact has no own number');

set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000002';
select public.freshsave_save_pickup('{"name":"Test Pantry","address":"100 Local Test Lane, Bangsar","whatsappNumber":null}');
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000001';
select is(public.freshsave_pickup_whatsapp((select id from whatsapp_booking)), null::text, 'removing the number revokes access for confirmed buyers');
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000002';
select public.freshsave_save_pickup('{"name":"Test Pantry","address":"100 Local Test Lane, Bangsar","whatsappNumber":"601112345678"}');
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000001';
select is(public.freshsave_pickup_whatsapp((select id from whatsapp_booking)), '601112345678', 'confirmed buyer receives the updated number');

reset role;
update public.reservations set collect_by=now()-interval '1 second' where id=(select id from whatsapp_booking);
set local role authenticated;
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000001';
select is(public.freshsave_pickup_whatsapp((select id from whatsapp_booking)), null::text, 'deadline cuts off access before the expiry job runs');
select * from finish();
rollback;
