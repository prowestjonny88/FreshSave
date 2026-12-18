-- Earlier listings may have no photos field. Keep them readable without mutating booked terms.
create or replace function freshsave_private.listing_json(l public.listings) returns jsonb
language sql stable set search_path = '' as $$
  select l.details || jsonb_build_object(
    'photos',case when jsonb_typeof(l.details->'photos')='array' then l.details->'photos' else '[]'::jsonb end,
    'id',l.id,'seller',l.seller_id,'batchId',l.batch_id,'name',l.product_name,'cat',l.category,
    'linked',l.food_id is not null,'total',l.total,'withdrawn',l.withdrawn,'removedQty',l.removed_qty,
    'price',l.price_sen::numeric / 100,'orig',l.original_sen::numeric / 100,
    'expiry',l.expiry,'expiryType',l.date_type,'pickupUntil',l.pickup_until,
    'pickFrom',to_char(l.opens_at,'HH24:MI'),'pickTo',to_char(l.closes_at,'HH24:MI'),
    'status',l.status,'moved',l.moved,'postedAt',freshsave_private.epoch(l.posted_at),
    'units',jsonb_build_object('total',l.total,'withdrawn',l.withdrawn,'held',g.held,'handed',g.handed,'avail',g.available)
  ) from freshsave_private.ledger(l) g
$$;
