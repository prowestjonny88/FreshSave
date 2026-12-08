create table freshsave_private.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null
);
create index push_subscriptions_owner on freshsave_private.push_subscriptions(owner);

create table freshsave_private.push_deliveries (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications(id) on delete cascade,
  subscription_id uuid not null references freshsave_private.push_subscriptions(id) on delete cascade,
  next_attempt timestamptz not null default now(),
  attempts smallint not null default 0,
  lease uuid,
  finished_at timestamptz,
  unique (notification_id, subscription_id)
);
create index push_deliveries_pending on freshsave_private.push_deliveries(next_attempt, id)
  where finished_at is null;

create function public.freshsave_enable_push(subscription jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  address text := subscription->>'endpoint';
  public_key text := subscription->'keys'->>'p256dh';
  secret_key text := subscription->'keys'->>'auth';
begin
  if not exists (select 1 from public.profiles where id = actor) then
    perform freshsave_private.fail('Sign in before enabling push alerts.', 'FS002');
  end if;
  if address is null or length(address) > 2048 or address !~
    '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|([a-z0-9-]+[.])+push[.]apple[.]com|([a-z0-9-]+[.])+notify[.]windows[.]com)/[^#[:space:]]+$'
    or coalesce(public_key, '') !~ '^[A-Za-z0-9_-]{87}$'
    or coalesce(secret_key, '') !~ '^[A-Za-z0-9_-]{22}$' then
    perform freshsave_private.fail('This browser provided an unsupported push subscription.');
  end if;
  -- Serialise concurrent opt-ins for this account before enforcing its device limit.
  perform 1 from public.profiles where id = actor for update;
  if not exists (select 1 from freshsave_private.push_subscriptions where owner = actor and endpoint = address)
    and (select count(*) from freshsave_private.push_subscriptions where owner = actor) >= 12 then
    perform freshsave_private.fail('Turn off alerts on another device before adding this one.');
  end if;
  insert into freshsave_private.push_subscriptions as device(owner, endpoint, p256dh, auth_secret)
  values (actor, address, public_key, secret_key)
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth_secret = excluded.auth_secret
  where device.owner = actor;
  if not found then
    perform freshsave_private.fail('This browser is registered to another FreshSave account.', 'FS003');
  end if;
end;
$$;

create function public.freshsave_disable_push(address text) returns void
language sql security definer set search_path = '' as $$
  delete from freshsave_private.push_subscriptions where owner = auth.uid() and endpoint = address
$$;

create function public.freshsave_push_enabled(address text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from freshsave_private.push_subscriptions where owner = auth.uid() and endpoint = address)
$$;

create function freshsave_private.enqueue_push() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.category in ('resv', 'expiry', 'expired', 'stock') then
    insert into freshsave_private.push_deliveries(notification_id, subscription_id)
    select new.id, id from freshsave_private.push_subscriptions where owner = new.owner;
  end if;
  return new;
end;
$$;

create trigger enqueue_web_push after insert on public.notifications
  for each row execute function freshsave_private.enqueue_push();

create function public.freshsave_claim_push()
returns table(id uuid, lease uuid, endpoint text, p256dh text, auth_secret text,
  notification_id uuid, category text, title text, href text, attempts smallint)
language sql security definer set search_path = '' as $$
  with ready as (
    select job.id
    from freshsave_private.push_deliveries job
    join public.notifications notice on notice.id = job.notification_id
    where job.finished_at is null and job.next_attempt <= now() and job.attempts < 5
      and notice.cleared_at is null and notice.created_at > now() - interval '1 day'
    order by job.next_attempt, job.id
    limit 30 for update of job skip locked
  ), leased as (
    update freshsave_private.push_deliveries job
    set lease = gen_random_uuid(), next_attempt = now() + interval '90 seconds', attempts = job.attempts + 1
    from ready where job.id = ready.id returning job.*
  )
  select job.id, job.lease, device.endpoint, device.p256dh, device.auth_secret,
    notice.id, notice.category, notice.title, notice.href, job.attempts
  from leased job
  join freshsave_private.push_subscriptions device on device.id = job.subscription_id
  join public.notifications notice on notice.id = job.notification_id
$$;

create function public.freshsave_finish_push(delivery uuid, claim uuid, outcome text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if outcome = 'gone' then
    delete from freshsave_private.push_subscriptions where id = (
      select subscription_id from freshsave_private.push_deliveries where id = delivery and lease = claim
    );
  elsif outcome in ('sent', 'failed', 'retry') then
    update freshsave_private.push_deliveries set
      lease = null,
      next_attempt = now() + (60 * power(2, attempts - 1)) * interval '1 second',
      finished_at = case when outcome <> 'retry' or attempts >= 5 then now() end
    where id = delivery and lease = claim;
  end if;
end;
$$;

revoke all on function public.freshsave_enable_push(jsonb),
  public.freshsave_disable_push(text), public.freshsave_push_enabled(text) from public, anon;
grant execute on function public.freshsave_enable_push(jsonb),
  public.freshsave_disable_push(text), public.freshsave_push_enabled(text) to authenticated;
revoke all on function public.freshsave_claim_push(),
  public.freshsave_finish_push(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.freshsave_claim_push(),
  public.freshsave_finish_push(uuid, uuid, text) to service_role;

-- Reuse the same date thresholds and dedupe keys as in-app reminders.
select cron.schedule('freshsave-push-reminders', '0 1 * * *', $job$
  select freshsave_private.reminders(profile)
  from public.profiles profile
  where exists (select 1 from freshsave_private.push_subscriptions where owner = profile.id);
$job$);
select cron.schedule('freshsave-prune-push', '25 1 * * *', $job$
  delete from freshsave_private.push_deliveries job using public.notifications notice
  where notice.id = job.notification_id and notice.created_at < now() - interval '2 days';
$job$);
