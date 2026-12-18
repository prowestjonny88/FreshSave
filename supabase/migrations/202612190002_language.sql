create function public.freshsave_language(lang text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if lang is null or lang not in ('ms','en') then raise exception 'Invalid language'; end if;
  update public.profiles set prefs=prefs||jsonb_build_object('language',lang) where id=auth.uid();
end;
$$;
revoke all on function public.freshsave_language(text) from public,anon;
grant execute on function public.freshsave_language(text) to authenticated;

drop function public.freshsave_claim_push();
create function public.freshsave_claim_push()
returns table(id uuid, lease uuid, endpoint text, p256dh text, auth_secret text,
  notification_id uuid, category text, title text, href text, attempts smallint, lang text)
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
    notice.id, notice.category, notice.title, notice.href, job.attempts, coalesce(profile.prefs->>'language','en')
  from leased job
  join freshsave_private.push_subscriptions device on device.id = job.subscription_id
  join public.notifications notice on notice.id = job.notification_id
  join public.profiles profile on profile.id=notice.owner
$$;

revoke all on function public.freshsave_claim_push() from public,anon,authenticated;
grant execute on function public.freshsave_claim_push() to service_role;
