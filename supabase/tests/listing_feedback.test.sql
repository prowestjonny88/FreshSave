begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

select is(freshsave_private.seller_response_deadline('2026-12-01 14:00+08','2026-12-03','10:00','21:00'),
  '2026-12-01 16:00+08'::timestamptz, 'two response hours during a single opening period');
select is(freshsave_private.seller_response_deadline('2026-12-01 20:30+08','2026-12-03','10:00','21:00'),
  '2026-12-02 11:30+08'::timestamptz, 'time already used before closing counts');
select is(freshsave_private.seller_response_deadline('2026-12-01 23:00+08','2026-12-03','10:00','21:00'),
  '2026-12-02 12:00+08'::timestamptz, 'an overnight request starts at opening');
select is(freshsave_private.seller_response_deadline('2026-12-03 20:15+08','2026-12-03','10:00','21:00'),
  '2026-12-03 20:30+08'::timestamptz, 'response time leaves at least 30 minutes for final pickup');
select is(freshsave_private.seller_response_deadline('2026-12-03 20:31+08','2026-12-03','10:00','21:00'),
  null::timestamptz, 'new requests close after the response cutoff');
select is(freshsave_private.seller_response_deadline('2026-12-01 23:00+08','2026-12-04','10:00','10:45'),
  '2026-12-04 10:15+08'::timestamptz, 'short pickup periods span multiple days');

set local role authenticated;
set local "request.jwt.claim.sub" = '01000000-0000-4000-8000-000000000002';

with draft as (
  select jsonb_build_object(
    'name','Photo test listing','cat','pantry','desc','Sealed pantry item.',
    'instr','Collect from the cashier.','pack','sealed','c1',true,'c2',true,'c3',true,
    'expiry',(now() at time zone 'Asia/Kuala_Lumpur')::date+3,'expiryType','best-before',
    'pickupUntil',(now() at time zone 'Asia/Kuala_Lumpur')::date+2,'pickFrom','00:00','pickTo','23:59',
    'qty',1,'price',4,'orig',8,'photos','[]'::jsonb
  ) as value
)
select throws_ok(format('select public.freshsave_command(''offerBatch'', %L)', value), 'FS001',
    'Add at least one product photo.', 'direct listings cannot be created without a photo')
from draft;

select throws_ok(format('select public.freshsave_command(''offerBatch'', %L)', jsonb_build_object(
    'batchId','02000000-0000-4000-8000-000000000002',
    'instr','Collect from the cashier.','pack','sealed','c1',true,'c2',true,'c3',true,
    'pickupUntil',(now() at time zone 'Asia/Kuala_Lumpur')::date+2,'pickFrom','00:00','pickTo','23:59',
    'qty',1,'price',4,'orig',8,'photos','[]'::jsonb
  )), 'FS001', 'Add at least one product photo.', 'stock listings cannot be created without a photo');

select * from finish();
rollback;
