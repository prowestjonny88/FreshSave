# Web Push setup

FreshSave queues Web Push alerts for reservation activity and food and stock date reminders, following the account’s existing notification preferences. Devices opt in from **Profile & settings → Notifications**. Push copy is suitable for the lock screen. The app shows the full details and pickup code after sign-in. Demo mode uses its existing foreground alerts.

## Configure a hosted Supabase environment

1. Apply the repository’s database migrations to the intended Supabase project. Use a different VAPID key pair for staging and production. Generate each pair with `npx web-push generate-vapid-keys --json`. Keep the private key in your secret store.
2. Set `VITE_WEB_PUSH_PUBLIC_KEY` to the VAPID public key for the matching Vercel environment and rebuild it. Use a stable HTTPS address. A browser subscription is tied to the origin that created it.
3. In the Supabase Edge Function secrets, set `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_VAPID_SUBJECT` (a monitored `mailto:` address), and `PUSH_DISPATCH_SECRET` (an independent, random secret of at least 32 characters). Deploy with `pnpm exec supabase functions deploy send-web-push --project-ref <project-ref>`. The function authenticates the dispatcher using its dedicated secret. Supabase supplies the service-role key to the function at runtime.
4. Create two secrets in that project’s Supabase Vault. Use `freshsave_push_function_url` for `https://<project-ref>.supabase.co/functions/v1/send-web-push` and `freshsave_push_dispatch_secret` for the exact `PUSH_DISPATCH_SECRET` value used by the Edge Function. Update the existing entries if rotating either value.
5. Run the following in the project’s SQL Editor to enable one dispatch attempt per minute. Scheduling the same named job again updates it. The migration schedules date reminder generation at 9 am Malaysia time.

```sql
create extension if not exists pg_net with schema extensions;

select cron.schedule('freshsave-dispatch-push', '* * * * *', $job$
  select net.http_post(
    url := endpoint.decrypted_secret,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || dispatch.decrypted_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 40000
  )
  from vault.decrypted_secrets endpoint
  cross join vault.decrypted_secrets dispatch
  where endpoint.name = 'freshsave_push_function_url'
    and dispatch.name = 'freshsave_push_dispatch_secret';
$job$);
```

To pause delivery, run `select cron.unschedule('freshsave-dispatch-push');`. Jobs older than one day are skipped. A transient failure is retried up to five total attempts. A provider response indicating the subscription is gone removes that device.

## Verify in staging

1. On a supported desktop browser, sign in to the Supabase-mode site and enable push in Profile & settings. On iPhone or iPad, use **Add to Home Screen**, then launch FreshSave from that icon and enable notifications there.
2. Close the buyer’s FreshSave tab or Home Screen app. From a separate retailer session, accept that buyer’s pending reservation. Allow up to a minute for the dispatcher and additional time for the browser’s push service.
3. Tap the buyer’s device alert and check that it opens the reservation. The alert itself should contain no pickup code. Disable push on that device, trigger another reservation event, and check that it appears in the app without a device alert.
4. If a device receives nothing, check its OS and browser notification settings, the function logs for errors, and the named cron job’s run history. Sign-out attempts to remove the browser’s subscription, so close the tab without signing out for the background delivery check.

Platform and scheduling references are available in [WebKit’s Web Push guide](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) and [Supabase’s scheduled functions guide](https://supabase.com/docs/guides/functions/schedule-functions).
