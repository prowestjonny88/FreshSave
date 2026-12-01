begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

insert into public.inventory (id, owner, quantity, expiry, date_type, purchased, details)
values ('04000000-0000-4000-8000-000000000001', '01000000-0000-4000-8000-000000000001',
  2, current_date + 14, 'best-before', current_date,
  '{"name":"Test crackers","cat":"pantry","status":"active","initial":2,"log":[]}');

set local role authenticated;
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000001';

select lives_ok($$select public.freshsave_command('useFood',
  '{"id":"04000000-0000-4000-8000-000000000001","qty":1,"type":"consumed"}')$$, 'can mark food as used');
select lives_ok($$select public.freshsave_command('undoFood',
  '{"id":"04000000-0000-4000-8000-000000000001"}')$$, 'can undo marking food as used');
select lives_ok($$select public.freshsave_command('useFood',
  '{"id":"04000000-0000-4000-8000-000000000001","qty":1,"type":"discarded"}')$$, 'can discard one unit');
select throws_ok($$select public.freshsave_command('undoFood',
  '{"id":"04000000-0000-4000-8000-000000000001"}')$$,
  'FS001', 'A confirmed discard can’t be undone.', 'an outdated Undo action cannot undo a discard');
select is((select quantity from public.inventory where id = '04000000-0000-4000-8000-000000000001'),
  1, 'the remaining quantity is preserved');

select * from finish();
rollback;
