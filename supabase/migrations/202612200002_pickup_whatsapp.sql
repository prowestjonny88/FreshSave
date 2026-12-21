create table freshsave_private.seller_pickup_contacts (
  seller_id uuid primary key references public.stores(id) on delete cascade,
  whatsapp_number text not null check (whatsapp_number ~ '^[1-9][0-9]{7,14}$')
);
revoke all on freshsave_private.seller_pickup_contacts from public, anon, authenticated;

-- Save the address and optional contact in the same transaction.
create function public.freshsave_save_pickup(input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  number text := nullif(input->>'whatsappNumber', '');
begin
  if number is not null and number !~ '^[1-9][0-9]{7,14}$' then
    perform freshsave_private.fail('Enter a valid WhatsApp number.', 'FS001', 'whatsappNumber');
  end if;
  perform public.freshsave_seller_command('sellerPickup', input);
  if input ? 'whatsappNumber' then
    if number is null then
      delete from freshsave_private.seller_pickup_contacts where seller_id = actor;
    else
      insert into freshsave_private.seller_pickup_contacts (seller_id, whatsapp_number)
      values (actor, number)
      on conflict (seller_id) do update set whatsapp_number = excluded.whatsapp_number;
    end if;
  end if;
  return null;
end;
$$;

-- A seller can read their own contact. A buyer must hold the specified, active booking.
create function public.freshsave_pickup_whatsapp(reservation_id uuid default null) returns text
language sql stable security definer set search_path = '' as $$
  select c.whatsapp_number
  from freshsave_private.seller_pickup_contacts c
  where c.seller_id = case when reservation_id is null then auth.uid() else (
    select r.seller_id from public.reservations r
    where r.id = reservation_id and r.buyer_id = auth.uid()
      and r.status = 'confirmed' and r.collect_by >= statement_timestamp()
      and freshsave_private.shop_day(statement_timestamp()) <=
        freshsave_private.last_pickup((r.terms->>'expiry')::date, (r.terms->>'expiryType')::public.printed_date_type)
  ) end
$$;

revoke all on function public.freshsave_save_pickup(jsonb), public.freshsave_pickup_whatsapp(uuid)
  from public, anon, authenticated;
grant execute on function public.freshsave_save_pickup(jsonb), public.freshsave_pickup_whatsapp(uuid)
  to authenticated;
