create table freshsave_private.label_scan_quota (
  scope text primary key,
  day date not null,
  used integer not null check (used >= 0)
);

create function public.freshsave_claim_label_scan(buyer uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  quota_day date := (statement_timestamp() at time zone 'UTC')::date;
  account_scope text := 'buyer:' || buyer::text;
  account_used integer;
  project_used integer;
begin
  if not exists (select 1 from public.profiles where id = buyer and role = 'individual') then
    return 'forbidden';
  end if;

  -- Take the project lock first so concurrent requests share a single daily allowance.
  insert into freshsave_private.label_scan_quota (scope, day, used) values ('project', quota_day, 0)
    on conflict (scope) do nothing;
  select case when day = quota_day then used else 0 end into project_used
    from freshsave_private.label_scan_quota where scope = 'project' for update;
  if project_used >= 60 then return 'limited'; end if;

  select case when day = quota_day then used else 0 end into account_used
    from freshsave_private.label_scan_quota where scope = account_scope;
  if account_used >= 12 then return 'limited'; end if;

  insert into freshsave_private.label_scan_quota (scope, day, used)
    values (account_scope, quota_day, coalesce(account_used, 0) + 1)
    on conflict (scope) do update set day = excluded.day, used = excluded.used;
  update freshsave_private.label_scan_quota set day = quota_day, used = project_used + 1
    where scope = 'project';
  return 'ok';
end;
$$;

revoke all on function public.freshsave_claim_label_scan(uuid) from public, anon, authenticated;
grant execute on function public.freshsave_claim_label_scan(uuid) to service_role;
