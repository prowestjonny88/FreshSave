# FreshSave

FreshSave tracks food dates and lets anyone list or reserve sealed surplus for pickup. The frontend uses React, TypeScript, Vite, and Tailwind CSS.

See [what FreshSave learned from UM Marketspace](docs/um-marketspace-learnings.md) for the design decisions behind the visual redesign.

## Run the standalone demo on Windows

Install Node.js 22.18 or newer and pnpm. From the project directory, run:

```powershell
pnpm install --frozen-lockfile
pnpm dev --host 127.0.0.1
```

Open [FreshSave](http://127.0.0.1:8443/). The standalone demo is the default, including in Figma Make. Its two sample accounts and records are stored in the browser. The login page has shortcuts for both accounts.

Choose **Scan barcode** or **Enter by hand** in **Add food** or **Sell food**. A barcode can fill the product name and category. Enter and confirm the date and date type from the pack. Optional device reminders require browser permission and work while FreshSave is open.

New listings require at least one product photo. Sellers get up to two hours during published pickup hours to respond. The response deadline leaves 30 minutes before the final pickup cutoff, and the buyer gets a separate collection deadline after acceptance.

## Run the shared local app

1. Start Docker Desktop with Linux containers. Install dependencies with the command above. The repo includes the Supabase CLI.
2. Run `pnpm db:start`. The FreshSave project uses API port `55421`, database port `55422`, and [local mail inbox port 55424](http://127.0.0.1:55424/).
3. Copy `.env.example` to `.env.local` and set `VITE_FRESHSAVE_MODE=supabase`. Set `VITE_SUPABASE_PUBLISHABLE_KEY` to the local publishable key from `pnpm exec supabase status`. Keep administrative keys out of Vite environment variables.
4. Run `pnpm dev --host 127.0.0.1` and open FreshSave in two independent browser profiles. Sign into one with `retailer@freshsave.test` and the other with `buyer@freshsave.test`. The test password is `demo1234` for both.

In the seller session, open **Sell food**, enter a product, add a test product photo, and confirm the units are set aside before publishing. Reserve a unit from the buyer session. Accept it as the seller, get the pickup code as the buyer, and enter it as the seller to record the handover.

Run `pnpm db:reset` to rebuild the local database from the migrations and seed. This clears the current FreshSave database. Run `pnpm exec supabase stop --project-id freshsave-local` to stop this project.

## Private hosted staging

Use a separate Supabase project and a protected Vercel preview. See [the staging runbook](docs/staging.md) for Auth settings, test accounts, and the release checks.

See [Web Push setup](docs/web-push.md) to enable background device alerts in Supabase mode.

## How the code is organized

- `src/App.tsx` defines hash routes and shared navigation. React screens live in `src/ui`.
- `src/domain` holds typed records, stock calculations, barcode validation, and Malaysian pickup-date rules. Screens use the feature contract in `src/services/contracts.ts`.
- The demo adapter reads the existing browser store. The Supabase adapter uses Auth and calls the database for stock and reservation changes. PostgreSQL keeps booked terms and reservation events and enforces permissions and stock limits.

## Verify changes

```powershell
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

Run browser tests with the demo server open. To try another port or browser, set `E2E_BASE_URL` or `CHROME_PATH`. See [the test instructions](tests/README.md) for the shared-mode and database checks.
