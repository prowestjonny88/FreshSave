begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

set local role authenticated;
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000001';
select lives_ok($$select public.freshsave_enable_push(jsonb_build_object(
  'endpoint', 'https://fcm.googleapis.com/fcm/send/test-device',
  'keys', jsonb_build_object('p256dh', repeat('A', 87), 'auth', repeat('B', 22))))$$,
  'an authenticated buyer can opt a device in');
select ok(public.freshsave_push_enabled('https://fcm.googleapis.com/fcm/send/test-device'),
  'the browser is enabled for its owner');
select lives_ok($$select public.freshsave_enable_push(jsonb_build_object(
  'endpoint', 'https://fcm.googleapis.com/fcm/send/test-device',
  'keys', jsonb_build_object('p256dh', repeat('A', 87), 'auth', repeat('B', 22))))$$,
  'retrying enrollment succeeds');
select throws_ok($$select public.freshsave_enable_push(jsonb_build_object(
  'endpoint', 'https://example.com/receive',
  'keys', jsonb_build_object('p256dh', repeat('A', 87), 'auth', repeat('B', 22))))$$,
  'FS001', 'This browser provided an unsupported push subscription.', 'enrollment rejects other endpoints');

set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000002';
select ok(not public.freshsave_push_enabled('https://fcm.googleapis.com/fcm/send/test-device'),
  'an unrelated account cannot see the subscription');
select throws_ok($$select public.freshsave_enable_push(jsonb_build_object(
  'endpoint', 'https://fcm.googleapis.com/fcm/send/test-device',
  'keys', jsonb_build_object('p256dh', repeat('A', 87), 'auth', repeat('B', 22))))$$,
  'FS003', 'This browser is registered to another FreshSave account.', 'an unrelated account cannot take over the subscription');
select public.freshsave_disable_push('https://fcm.googleapis.com/fcm/send/test-device');
select ok(not has_function_privilege('authenticated', 'public.freshsave_claim_push()', 'EXECUTE'),
  'an authenticated user cannot read the delivery queue');
reset role;

insert into public.notifications (owner, category, title, href, dedupe_key)
values
  ('01000000-0000-4000-8000-000000000001', 'expiry', 'Buyer fixture', '/inventory', 'push:buyer'),
  ('01000000-0000-4000-8000-000000000002', 'expiry', 'Retailer fixture', '/batches', 'push:retailer');
select is((select count(*) from freshsave_private.push_subscriptions), 1::bigint,
  'the retry and unrelated opt-out leave one subscription');
select is((select count(*) from freshsave_private.push_deliveries), 1::bigint,
  'only the opted-in account receives a queued delivery');

create temporary table first_claim as select * from public.freshsave_claim_push();
select is((select title from first_claim), 'Buyer fixture', 'the dispatcher gets the buyer’s notification');
select is((select count(*) from public.freshsave_claim_push()), 0::bigint,
  'a second dispatcher cannot claim a job with an active lease');
select public.freshsave_finish_push(id, lease, 'retry') from first_claim;
select is((select next_attempt from freshsave_private.push_deliveries), now() + interval '60 seconds',
  'a transient error defers the next attempt');

update freshsave_private.push_deliveries set next_attempt = now();
create temporary table second_claim as select * from public.freshsave_claim_push();
select public.freshsave_finish_push(id, lease, 'gone') from first_claim;
select is((select attempts from second_claim), 2::smallint, 'the delivery can be retried with a new lease');
select is((select lease from freshsave_private.push_deliveries), (select lease from second_claim),
  'a stale attempt cannot remove the current subscription');
select public.freshsave_finish_push(id, lease, 'gone') from second_claim;
select ok(not exists(select from freshsave_private.push_subscriptions)
  and not exists(select from freshsave_private.push_deliveries)
  and exists(select from public.notifications where dedupe_key = 'push:buyer'),
  'an expired subscription is removed and the in-app alert is retained');

select * from finish();
rollback;
