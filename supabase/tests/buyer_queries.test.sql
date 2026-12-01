begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

update public.profiles set prefs = '{}' where id = '01000000-0000-4000-8000-000000000001';

insert into public.inventory (owner, quantity, expiry, date_type, purchased, details)
select '01000000-0000-4000-8000-000000000001', 1, current_date + 14, 'best-before', current_date,
  jsonb_build_object('name','Pantry item ' || n, 'cat','pantry', 'status','active')
from generate_series(1, 101) n;

insert into public.inventory (id, owner, quantity, expiry, date_type, purchased, details)
values
  ('04000000-0000-4000-8000-000000000001','01000000-0000-4000-8000-000000000001',9,current_date + 30,'best-before',current_date,
    '{"name":"Apple juice","cat":"drinks","status":"active"}'),
  ('04000000-0000-4000-8000-000000000002','01000000-0000-4000-8000-000000000001',0,current_date + 30,'best-before',current_date,
    '{"name":"Apple juice, used","cat":"drinks","status":"used","closedAt":2000}'),
  ('04000000-0000-4000-8000-000000000003','01000000-0000-4000-8000-000000000003',99,current_date + 30,'best-before',current_date,
    '{"name":"Apple juice, private","cat":"drinks","status":"active"}');

insert into public.notifications (owner, category, title, href)
select '01000000-0000-4000-8000-000000000001', 'expiry', 'Unread ' || n, '/inventory'
from generate_series(1, 25) n;
insert into public.notifications (owner, category, title, href, unread, cleared_at)
values
  ('01000000-0000-4000-8000-000000000003','expiry','Other buyer','/inventory',true,null),
  ('01000000-0000-4000-8000-000000000001','expiry','Already read','/inventory',false,null),
  ('01000000-0000-4000-8000-000000000001','expiry','Already cleared','/inventory',false,now());

set local role authenticated;
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000001';
select is(jsonb_array_length(public.freshsave_view('inventory','{"inventoryStatus":"active"}')->'inventory'),
  100, 'inventory defaults to a 100-item page');
select is(public.freshsave_view('inventory','{"inventoryStatus":"active"}')->>'more',
  'true', 'pagination indicates more than 100 results');
select is(public.freshsave_view('inventory','{"inventoryStatus":"active","search":"APPLE","inventoryCategories":["drinks"]}')->'inventory'->0->>'name',
  'Apple juice', 'search and category filters reach a match beyond the first page');
select is(public.freshsave_view('inventory','{"inventoryStatus":"active","search":"APPLE","inventoryCategories":["drinks"]}')->'inventoryCounts'->>'active',
  '102', 'status counts cover all of the current buyer’s items independently of filters');
select is(public.freshsave_view('inventory','{"inventoryStatus":"active","sort":"qty"}')->'inventory'->0->>'qty',
  '9', 'quantity sorting happens before pagination and excludes private items');
select is(public.freshsave_view('inventory','{"inventoryStatus":"active","sort":"name"}')->'inventory'->0->>'name',
  'Apple juice', 'name sorting happens before pagination');
select is(public.freshsave_view('inventory','{"inventoryStatus":"history","item":"04000000-0000-4000-8000-000000000001","offset":100,"search":"no match"}')->'inventory'->0->>'name',
  'Apple juice', 'a direct item link opens independently of filters and pagination');
select is(public.freshsave_view('inventory','{"inventoryStatus":"history"}')->'inventory'->0->>'status',
  'used', 'history returns closed items');
select is(public.freshsave_view('market')->>'unreadTotal', '25', 'unread badge counts all unread items owned by this buyer');
select is(jsonb_array_length(public.freshsave_view('market')->'notifs'), 20, 'market still loads only 20 recent notifications');

reset role;
-- Put the published offer inside the final 30 minutes of its pickup window.
update public.listings set
  pickup_until = freshsave_private.shop_day(now() + interval '15 minutes'),
  closes_at = greatest(time '00:00:01', ((now() + interval '15 minutes') at time zone 'Asia/Kuala_Lumpur')::time)
where id = '03000000-0000-4000-8000-000000000001';

set local role authenticated;
select is(jsonb_array_length(public.freshsave_view('market')->'listings'),
  0, 'market excludes listings inside the minimum booking lead time');

set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000002';
select throws_ok($$select public.freshsave_command('saveFood',
  '{"name":"Missing date","cat":"pantry","qty":1,"expiry":"","expiryType":"best-before"}')$$,
  'FS001', 'Enter the date printed on the pack.', 'retailer batch date rejection is field-specific');

select * from finish();
rollback;
