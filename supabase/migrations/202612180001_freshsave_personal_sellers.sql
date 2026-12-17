-- Personal sellers use the existing direct listing, reservation and stock ledger.
-- Retailer batch counting stays in the retailer command path.
create function public.freshsave_seller_command(action text, input jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  person public.profiles;
  area record;
  display_name text := trim(input->>'name');
  address text := trim(input->>'address');
begin
  select * into person from public.profiles where id = actor;
  if not found then perform freshsave_private.fail('Sign in and complete your profile first.', 'FS002'); end if;

  if action = 'sellerPickup' then
    if person.role <> 'individual' then
      perform freshsave_private.fail('Edit your store details in Profile & settings.', 'FS002');
    end if;
    select * into area from freshsave_private.area(person.loc);
    if not found or coalesce(length(display_name),0) not between 2 and 100
      or coalesce(length(address),0) not between 8 and 300 then
      perform freshsave_private.fail('Enter a seller name and a public pickup address.');
    end if;
    insert into public.stores (id, name, address, x, y)
      values (actor, display_name, address, area.x, area.y)
      on conflict (id) do update
        set name = excluded.name, address = excluded.address, x = excluded.x, y = excluded.y;
    return null;
  end if;

  if not exists (select 1 from public.stores where id = actor) then
    perform freshsave_private.fail('Set up your public pickup location first.', 'FS002');
  end if;
  if action = 'offerBatch' then
    if person.role = 'individual' and input->>'batchId' is not null then
      perform freshsave_private.fail('Counting and listing from store stock requires a retailer account.', 'FS002');
    end if;
    return freshsave_private.offer_batch(input, actor);
  elsif action in ('moveListing', 'closeListing') then
    perform freshsave_private.manage_listing(action, input, actor);
    return null;
  end if;
  perform freshsave_private.fail('This operation is unavailable.');
  return null;
exception
  when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
    perform freshsave_private.fail('One of the fields has an invalid value.');
    return null;
end;
$$;

revoke all on function public.freshsave_seller_command(text,jsonb) from public, anon;
grant execute on function public.freshsave_seller_command(text,jsonb) to authenticated;

create or replace function freshsave_private.store_json(s public.stores) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id',s.id,'role',p.role,'name',s.name,'area',s.address,
    'kind',case when p.role = 'retailer' then 'Retailer' else 'Individual' end,
    'hours','See listing collection hours','x',s.x,'y',s.y,'hue','#4f6f55',
    'defaultInstr',s.default_instructions,'pickupReady',true)
    from public.profiles p where p.id = s.id
$$;

create function freshsave_private.snapshot_seller_role() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.terms := jsonb_set(new.terms, '{sellerRole}',
    (select to_jsonb(role) from public.profiles where id = new.seller_id));
  return new;
end;
$$;

create trigger snapshot_seller_role before insert on public.reservations
  for each row execute function freshsave_private.snapshot_seller_role();

-- A verified email may submit a store application. Only an operator can grant the role.
create table freshsave_private.retailer_applications (
  user_id uuid primary key references auth.users(id) on delete cascade,
  contact_name text not null,
  store_name text not null,
  pickup_address text not null,
  loc text not null,
  submitted_at timestamptz not null default now(),
  approved_at timestamptz
);

create function freshsave_private.capture_retailer_application() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  applicant jsonb := new.raw_user_meta_data->'freshsave_retailer_application';
  details jsonb := new.raw_user_meta_data->'freshsave_profile';
  contact_name text := trim(details->>'name');
  store_name text := trim(applicant->>'store');
  pickup_address text := trim(applicant->>'address');
begin
  if jsonb_typeof(applicant) = 'object'
    and length(contact_name) between 2 and 100
    and length(store_name) between 2 and 100
    and length(pickup_address) between 8 and 300
    and exists (select 1 from freshsave_private.area(details->>'loc')) then
    insert into freshsave_private.retailer_applications (user_id, contact_name, store_name, pickup_address, loc)
      values (new.id, contact_name, store_name, pickup_address, details->>'loc')
      on conflict (user_id) do nothing;
  end if;
  return new;
end;
$$;

create trigger capture_retailer_application after insert or update of email_confirmed_at on auth.users
  for each row when (new.email_confirmed_at is not null)
  execute function freshsave_private.capture_retailer_application();

create function public.freshsave_approve_retailer(applicant_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  application freshsave_private.retailer_applications;
  area record;
begin
  select * into application from freshsave_private.retailer_applications
    where user_id = applicant_id for update;
  if not found then perform freshsave_private.fail('Retailer application not found.'); end if;
  if application.approved_at is not null then return; end if;
  select * into area from freshsave_private.area(application.loc);
  insert into public.profiles (id, role, name, loc)
    values (applicant_id, 'retailer', application.contact_name, application.loc)
    on conflict (id) do update set role = 'retailer', loc = excluded.loc, onboard = true;
  insert into public.stores (id, name, address, x, y)
    values (applicant_id, application.store_name, application.pickup_address, area.x + 0.3, area.y + 0.2)
    on conflict (id) do update
      set name = excluded.name, address = excluded.address, x = excluded.x, y = excluded.y;
  update freshsave_private.retailer_applications set approved_at = now() where user_id = applicant_id;
end;
$$;

revoke all on function public.freshsave_approve_retailer(uuid) from public, anon, authenticated;
grant execute on function public.freshsave_approve_retailer(uuid) to service_role;
