# Private FreshSave staging

Staging uses an isolated hosted Supabase project and a Vercel Preview with Vercel Authentication. Demo mode remains the build default.

## Access and setup

1. Sign in to the Supabase and Vercel teams that should own staging with `pnpm exec supabase login` and `npx.cmd vercel login`. Have an account owner select the organization and project if either team has more than one candidate.
2. Create or select a dedicated FreshSave staging Supabase project. Link to that project's reference with `pnpm exec supabase link --project-ref <staging-ref>`. Run `pnpm exec supabase db push --remote=<staging-ref> --dry-run`, verify the target in the output, then run `pnpm exec supabase db push --remote=<staging-ref>`. The migrations create the private photo bucket, the expiry job, and the shared barcode catalogue. The local seed contains test accounts and listings and is for `db:reset` on disposable local data.
3. Link the repository directory to a Vercel project with `npx.cmd vercel link`. Enable **Settings → Deployment Protection → Vercel Authentication → Standard Protection**. Use **Preview** for the staging deployment and environment variables. The repository's `vercel.json` sets the Vite build and the `dist` output directory.
4. In the Vercel project's Preview environment, set `VITE_FRESHSAVE_MODE=supabase`, `VITE_SUPABASE_URL` to the staging project's HTTPS API URL, and `VITE_SUPABASE_PUBLISHABLE_KEY` to its publishable key. Keep server-side credentials out of frontend environment variables.
5. Run `npx.cmd vercel deploy --environment preview`. Verify the target is Preview, then open its URL in a signed-out browser to confirm Vercel blocks access before sharing it. In Supabase Auth URL Configuration, set the Site URL and exact Redirect URL to the staging preview origin, including the trailing slash. Update these settings if the staging origin changes.
6. Enable email confirmation. Configure custom SMTP for test inboxes outside Supabase's allowed built-in recipients. Start with Auth sign-ups disabled for the invite-only staging run. To test registration against hosted Auth, enable it only during a controlled test with a dedicated tester inbox, then disable it again.

Vercel can require an initial Production deployment for a new project. With the owner's approval, use a blank static placeholder with `--prod --skip-domain`. Verify that its generated URL requires Vercel Authentication and the Production domain is unassigned before uploading FreshSave as a Preview. A shareable demo belongs in a separate Vercel project configured only for `VITE_FRESHSAVE_MODE=demo`.

## Provision staging testers

Create a buyer, retailer, and unrelated buyer in Supabase Auth using unique test emails and strong unique passwords. Confirm those test users and provision their FreshSave profiles in the staging SQL editor. Replace the three emails with the actual test emails first.

```sql
begin;

insert into public.profiles (id, role, name, loc, onboard)
select u.id, v.role::public.account_role, v.name, 'bangsar', false
from auth.users u
join (values
  ('buyer@example.test', 'individual', 'Staging Buyer'),
  ('retailer@example.test', 'retailer', 'Staging Retailer'),
  ('second-buyer@example.test', 'individual', 'Second Staging Buyer')
) v(email, role, name) on lower(u.email) = v.email
on conflict (id) do nothing;

insert into public.stores (id, name, address, x, y)
select p.id, 'Staging Test Pantry', 'Staging pickup counter, Bangsar', 0.4, 0.3
from public.profiles p join auth.users u on u.id = p.id
where lower(u.email) = 'retailer@example.test' and p.role = 'retailer'
on conflict (id) do nothing;

commit;
```

## Test gate

- Sign in to the protected preview, then use separate browser profiles for the FreshSave buyer and retailer. As the retailer, record, count, publish, and put aside sealed test stock. As the buyer, reserve a unit. Accept as the retailer, retrieve the pickup code as the buyer, and complete handover as the retailer. Confirm the ledger and add the collected food to the buyer's inventory.
- Check that the unrelated buyer cannot read or modify the reservation and that the retailer cannot read the buyer's pickup code. Verify a last-unit race and a retried reservation against staging test stock. Check private photo access and the `freshsave-reservation-expiry` run in Supabase Cron.
- On the hosted URL, verify email confirmation and password reset in the initiating browser. Verify uploading and scanning a label on a physical phone as part of staging sign-off.

The script `pnpm test:e2e:supabase` writes local fixtures and expects their fixed IDs. Use it with the disposable local test stack. Use the provisioned users and staging stock for the hosted test gate.

## Public sign-up and retailer applications

Personal accounts can buy after email confirmation and can publish sealed-food listings after entering a public seller name and pickup location. Open **My food → Sell food** or **Account menu → My listings**. Personal listings use the same date, photo, availability and pickup rules as retailer listings. Batch counting and store stock tools require an approved retailer account.

Retailer sign-up creates a personal account and submits the store application when the email is confirmed. Review the submitted name, neighbourhood, and pickup address in the intended project's SQL Editor. Once the store is approved, run the approval function with the applicant's user ID. The role and store update together.

```sql
select a.user_id, u.email, a.contact_name, a.store_name, a.pickup_address, a.loc, a.submitted_at
from freshsave_private.retailer_applications a
join auth.users u on u.id = a.user_id
where a.approved_at is null
order by a.submitted_at;

select public.freshsave_approve_retailer('<approved-user-id>'::uuid);
```

## Gemini label scanning

1. Apply the scan quota migration to the staging Supabase project, then deploy `extract-label-date` with `pnpm exec supabase functions deploy extract-label-date --remote=<staging-ref>`. The function validates the FreshSave Auth session and limits scans to 12 per buyer and 60 per project per UTC day.
2. In the staging project’s **Edge Functions → Secrets**, save `GEMINI_API_KEY` with the Google AI Studio key. The trial also accepts `TRIAL_KEY` when `GEMINI_API_KEY` is empty. The preview build needs only `VITE_GEMINI_LABEL_SCAN=true`. Set it on the preview deployment to enable Gemini or omit it to use local OCR. The Gemini key belongs in Supabase.
3. Use the Google free tier for sample labels. FreshSave sends the camera guide crop or uploaded image to Google for extraction and keeps the scan request out of database records. The buyer reviews the result before saving. A month-only scan leaves the date field blank because the current inventory record requires a day.
4. Test `31 12 2027`, `23DEC26`, and a pack marked `MFG 03/25` and `EXP 03/27`. Check camera, upload, retry, manual entry, and an unavailable provider. In retailer **Add stock**, test both catalogue paths and confirm the printed batch date by hand.

[Supabase Edge Function secrets](https://supabase.com/docs/guides/functions/secrets) · [Gemini pricing and data use](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

[Vercel Preview deployment](https://vercel.com/docs/projects/deploy-from-cli) · [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection) · [Supabase migrations](https://supabase.com/docs/guides/deployment/database-migrations) · [Supabase Auth redirects](https://supabase.com/docs/guides/auth/redirect-urls)
