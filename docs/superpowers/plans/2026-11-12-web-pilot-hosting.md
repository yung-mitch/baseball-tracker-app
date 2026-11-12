# Web Pilot Hosting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the existing web app online for a 10–50 person pilot: a production Supabase Free project, the web build on Cloudflare, real auth emails with a working sign-up confirmation link, manual deploys, a keep-alive and nightly encrypted backups.

**Architecture:** The app keeps talking to Supabase (Auth, PostgREST, Realtime) unchanged, except for one new auth flow: the sign-up confirmation link, built in the same way as the password-reset link (PKCE code in the query, parsed by `auth-redirect.ts`, handled with fixed wording, and gated in the root layout). Hosting is configuration: a Cloudflare Worker with static assets serves `dist/` with a single-page fallback, so direct links to dynamic routes load. Three GitHub workflows and one Worker cover deploy, backup and keep-alive. The product owner runs every dashboard and secret step from a runbook.

**Tech Stack:** Expo SDK 57 (static web export), expo-router, supabase-js (PKCE), Supabase CLI 2.122.0, Cloudflare Workers (static assets and cron trigger) via `wrangler`, GitHub Actions, Resend (SMTP), gpg, Jest and React Native Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-12-web-pilot-hosting-design.md`

## Global Constraints

- Read https://docs.expo.dev/versions/v57.0.0/ before touching Expo APIs or the web export (`AGENTS.md`).
- No code changes to the app's data layer. The only app change is the sign-up confirmation link (Tasks 1–4).
- Fixed wording only: never show text from a link or an auth error in the confirmation flow.
- Never build a session from a URL token. Only exchange a PKCE `?code=` from the query, as `recovery-links.ts` does.
- No secret or production key is committed. Production values live only in GitHub Actions secrets and in the Supabase, Cloudflare and Resend dashboards. Claude never types, holds or echoes them.
- Production gets no `supabase/seed.sql`.
- Deploys are manual (`workflow_dispatch`), only from `main`, only for a commit whose CI run succeeded. Migrations run before the web publish.
- Backups are encrypted (gpg, symmetric, passphrase in secrets) and kept 30 days. Keep-alive runs every 3 days on a Cloudflare cron trigger.
- Free-plan database connections from GitHub runners go through the Supabase **session pooler** (port 5432 on the pooler host), never the IPv6-only direct host.
- The web app lives at `app.<domain>`. Until the domain exists, everything uses the Worker's default `*.workers.dev` URL.
- The Supabase CLI stays at `2.122.0`, matching `ci.yml`.
- Every task updates the handbook pages it affects in the same commit (`docs/handbook/README.md` "Keeping it current").

## Review Focus

1. **A confirmation link opened on another device** (signed up on a laptop, link opened on a phone). There's no PKCE verifier, so the exchange fails. The user should see "Your email is confirmed. Sign in to continue," not an error. Supabase confirms the address before redirecting. Test: Task 2, `no verifier → confirmed`.
2. **A confirmation link opened while someone is signed in,** possibly a different account. Nothing is exchanged and the session isn't replaced. Test: Task 2, `signed in → confirmed without exchange`.
3. **An expired or used confirmation link.** The user should see fixed wording and have a way to get a new email. Test: Task 2, the error-link case. Task 4 covers resend from sign-in.
4. **A direct open or refresh of a dynamic route in production** (`/game/<uuid>`, `/stats/player/<uuid>`). The page should load, not 404. Check: Task 5 step "wrangler dev deep-link check".
5. **A deploy started from a branch other than `main`, or from a commit whose CI failed or is still running.** It must be refused before any migration runs. Check: Task 6 guard step and its dry-run.

---

### Task 1: Parse confirmation links

**Files:**
- Modify: `src/lib/auth-redirect.ts`
- Test: `src/lib/__tests__/auth-redirect.test.ts`

**Interfaces:**
- Produces:
  - `export const CONFIRM_EMAIL_PATH = '/confirm-email'`
  - `export type AuthLink = { kind: 'code'; code: string } | { kind: 'error'; expired: boolean }`
  - `export function parseConfirmationLink(url: string): AuthLink | null`
  - `RecoveryLink` stays exported as an alias of `AuthLink`, so existing imports keep working.
  - `parseRecoveryLink` keeps its behavior.

- [ ] **Step 1: Write failing tests** in `auth-redirect.test.ts`, mirroring the existing `parseRecoveryLink` cases:
  - `parseConfirmationLink('http://localhost:8081/confirm-email?code=abc')` → `{ kind: 'code', code: 'abc' }`
  - `parseConfirmationLink('baseballscoringapp://confirm-email?code=abc')` → code `abc`
  - `parseConfirmationLink('https://app.example.com/confirm-email#error=access_denied&error_code=otp_expired')` → `{ kind: 'error', expired: true }`
  - `parseConfirmationLink('http://localhost:8081/reset-password?code=abc')` → `null`
  - `parseRecoveryLink('http://localhost:8081/confirm-email?code=abc')` → `null` (the two flows never cross)
  - `parseConfirmationLink('http://localhost:8081/confirm-email?access_token=x')` → `null`
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/auth-redirect.test.ts`. Expected: the new tests fail (`parseConfirmationLink` is not exported).
- [ ] **Step 3: Implement.** Extract the body of `parseRecoveryLink` into a private `parseAuthLink(url: string, path: string): AuthLink | null`. Both exported parsers call it with their path. Extend the file's doc comment to cover the confirmation link.
- [ ] **Step 4: Run** the same command. Expected: all tests pass.
- [ ] **Step 5: Commit** `feat(auth): parse sign-up confirmation links`.

### Task 2: Handle a confirmation link

**Files:**
- Create: `src/lib/confirmation-links.ts`
- Test: `src/lib/__tests__/confirmation-links.test.ts`

**Interfaces:**
- Consumes: `AuthLink` (Task 1). From `recovery-links.ts`: `RecoveryAuth`, `EXCHANGE_TIMEOUT_MS` and `failureOfExchangeError`. Export its `withTimeout` and reuse it rather than copying it.
- Produces:
  - `export type ConfirmationResult = { status: 'signed-in' } | { status: 'confirmed' } | { status: 'failed'; message: string }`
  - `export function handleConfirmationLink(link: AuthLink, auth: RecoveryAuth, timeoutMs?: number): Promise<ConfirmationResult>`
  - `export const CONFIRMED_MESSAGE = 'Your email is confirmed. Sign in to continue.'`
  - `export function confirmationFailureMessage(expired: boolean): string`, returning exactly:
    - expired: `'This confirmation link is invalid or has expired. Sign in with your email and password to get a new one.'`
    - otherwise: `'This confirmation link could not be used. Sign in with your email and password to get a new one.'`

**Rules** (these mirror the reset flow, and each one has a test):

| Input | Result | Exchange called? |
|---|---|---|
| error link, `expired: true` | `failed` with the expired message | no |
| error link, `expired: false` | `failed` with the generic message | no |
| code, `getSession` returns an error | `failed` with the generic message (fail closed) | no |
| code, someone already signed in | `confirmed` | no |
| code, exchange succeeds | `signed-in` | yes |
| code, exchange error maps to `no-verifier` or `expired` (via `failureOfExchangeError`) | `confirmed`. Auth confirmed the email before redirecting, and the code was only unusable here. | yes |
| code, exchange throws, times out, or fails with an `unknown` error | `failed` with the generic message | yes |

- [ ] **Step 1: Write the failing tests,** one per row above. Use a fake `RecoveryAuth` built the way `recovery-links.test.ts` builds one.
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/confirmation-links.test.ts`. Expected: fails, because the module doesn't exist yet.
- [ ] **Step 3: Implement** `handleConfirmationLink` in `src/lib/confirmation-links.ts`. There's no handled-link memory: a re-delivered link after success finds a session and returns `confirmed`. Put a header comment explaining why it differs from `recovery-links.ts`.
- [ ] **Step 4: Run** the same test file plus `src/lib/__tests__/recovery-links.test.ts`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(auth): handle sign-up confirmation links`.

### Task 3: Wire confirmation into auth and the route gate

**Files:**
- Modify: `src/lib/auth.tsx`, `src/lib/route-gate.ts`, `src/app/_layout.tsx`
- Test: `src/lib/__tests__/auth.test.tsx`, `src/lib/__tests__/route-gate.test.ts`

**Interfaces:**
- Consumes: `parseConfirmationLink`, `CONFIRM_EMAIL_PATH` (Task 1), `handleConfirmationLink`, `ConfirmationResult` (Task 2).
- Produces, on `AuthContextValue`:
  - `emailConfirmation: EmailConfirmation | null`, where `export type EmailConfirmation = { status: 'verifying' } | { status: 'confirmed' } | { status: 'failed'; message: string }`. A `signed-in` result clears it to `null`, so the gate moves to the app or onboarding.
  - `endEmailConfirmation(): void`
  - `resendConfirmation(email: string): Promise<void>`, which calls `supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: confirmEmailRedirectUrl() } })` and throws on error.
  - `export function confirmEmailRedirectUrl(): string`, returning `Linking.createURL(CONFIRM_EMAIL_PATH)`.
  - `signUp` now passes `options.emailRedirectTo: confirmEmailRedirectUrl()`.
- Produces in `route-gate.ts`: `RouteGate` gains `'confirmation'`. The input gains `emailConfirmation: boolean`. The order is: `passwordRecovery` → `'recovery'`, then `emailConfirmation` → `'confirmation'`, then the existing rules.

- [ ] **Step 1: Write the failing tests.**
  - `route-gate.test.ts`:
    - `emailConfirmation: true, signedIn: false` → `'confirmation'`
    - `passwordRecovery: true, emailConfirmation: true` → `'recovery'`
    - `emailConfirmation: true, authLoading: true` → `'confirmation'`
  - `auth.test.tsx`, following the existing reset-link tests:
    - `signUp` passes `emailRedirectTo` ending in `/confirm-email`.
    - A delivered `…/confirm-email?code=C` sets `emailConfirmation` to `verifying`, calls `exchangeCodeForSession('C')`, and on success ends with `emailConfirmation === null`.
    - Exchange error `pkce_code_verifier_not_found` ends with `{ status: 'confirmed' }`.
    - A `…/reset-password?code=C` delivery does not touch `emailConfirmation`.
    - `resendConfirmation` calls `auth.resend` with `type: 'signup'` and the trimmed email.
    - `signOut` clears `emailConfirmation`.
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/auth.test.tsx src/lib/__tests__/route-gate.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement.**
  - In `auth.tsx`, extend the existing delivery handling. One delivery is parsed as a recovery link first, then as a confirmation link. Ignore confirmation links while a confirmation is `verifying`, and call `clearAuthParamsFromAddressBar()` before the exchange.
  - In `_layout.tsx`, pass `emailConfirmation: !!emailConfirmation` to `routeGate`. Add `<Stack.Protected guard={gate === 'confirmation'}><Stack.Screen name="confirm-email" /></Stack.Protected>`.
- [ ] **Step 4: Run** the same command plus `npx tsc --noEmit`. Expected: tests pass. `tsc` reports a missing `confirm-email` route until Task 4, so make the route file a placeholder that renders `null` now and finish it in Task 4.
- [ ] **Step 5: Commit** `feat(auth): confirmation link state and route gate`.

### Task 4: Confirmation screens, resend, local config, handbook

**Files:**
- Modify: `src/app/confirm-email.tsx` (placeholder from Task 3), `src/app/(auth)/sign-up.tsx`, `src/app/(auth)/sign-in.tsx`, `supabase/config.toml`
- Test: `src/components/__tests__/AuthScreens.test.tsx`
- Docs: `docs/handbook/architecture.md` (auth flows), `docs/handbook/decisions.md` (new entry: "Sign-up confirmation links are PKCE links handled like reset links; a link opened on another device confirms but does not sign in"), `docs/handbook/testing.md` (manual check using Mailpit)

**Interfaces:**
- Consumes: `emailConfirmation`, `endEmailConfirmation` and `resendConfirmation` (Task 3), `CONFIRMED_MESSAGE` (Task 2).

**Screen behavior (exact copy):**
- `confirm-email`:
  - `verifying`: `LoadingState`.
  - `confirmed`: title "Email confirmed", body `CONFIRMED_MESSAGE`, primary button "Sign in" → `endEmailConfirmation()`.
  - `failed`: title "Confirm email", `ErrorText` with the message, primary button "Back to sign in" → `endEmailConfirmation()`.
  - Use the same `Shell` layout as `reset-password.tsx`.
- `sign-up`: the existing "Check your email" view gains a secondary button, "Resend email". It calls `resendConfirmation(email)`, then shows "Sent. Check your inbox." or "Couldn't send the email. Try again in a minute." Never show the server's text.
- `sign-in`: when `signIn` throws an error with `code === 'email_not_confirmed'`, show "Confirm your email first. Check your inbox for the link." plus a secondary button, "Resend confirmation email", with the same sent and failed wording as above.

- [ ] **Step 1: Write failing render tests** in `AuthScreens.test.tsx` for each state and button above, mocking `useSession` the way the file already does.
- [ ] **Step 2: Run** `npx jest src/components/__tests__/AuthScreens.test.tsx`. Expected: the new tests fail.
- [ ] **Step 3: Implement** the three screens.
- [ ] **Step 4: Update `supabase/config.toml`.**
  - Add the four `confirm-email` counterparts of the existing `reset-password` entries to `additional_redirect_urls`.
  - Rewrite the "Sign-up:" comment block, which currently says the app has no confirmation handler.
  - Keep `enable_confirmations = false` locally.
  - Add a comment explaining how to turn confirmations on locally to test with Mailpit, and that production turns them on.
- [ ] **Step 5: Manual check.**
  - Set `enable_confirmations = true` locally and restart Supabase.
  - Run `npm run web`, sign up, open the Mailpit link (http://127.0.0.1:54324) in the same browser, and confirm you land signed in on onboarding.
  - Open the same link again: it shows "Email confirmed".
  - Revert `enable_confirmations`.
- [ ] **Step 6: Run** `npx jest --maxWorkers=2`, `npx tsc --noEmit` and `npm run lint`. Expected: all pass.
- [ ] **Step 7: Update the handbook pages listed above, then commit** `feat(auth): confirm-email screen and resend; handbook`.

### Task 5: Cloudflare web hosting config

**Files:**
- Create: `wrangler.jsonc` (repo root)
- Modify: `package.json` (devDependency `wrangler`, script `"build:web": "expo export --platform web --output-dir dist"`), `.gitignore` (`.wrangler/`)
- Docs: `docs/handbook/tech-stack.md`

**Decisions:**
- **Cloudflare Workers with static assets,** not Pages. It's Cloudflare's current recommendation for new static sites.
- **`wrangler.jsonc` settings:**
  - `name: "mllb-web"`
  - `compatibility_date` set to the date of the change
  - `assets: { directory: "./dist", not_found_handling: "single-page-application" }`
  - No Worker script
- **Why the single-page fallback:** any path without a pre-rendered HTML file (dynamic routes like `/game/<uuid>`) is served `index.html`, and expo-router resolves the route on the client. This is the fix for Review Focus item 4.

- [ ] **Step 1: Build** with `npm run build:web`. Expected: `dist/` contains `index.html` and the route HTML files.
- [ ] **Step 2: Run** `npx wrangler dev` (local, no account needed), with the local Supabase stack running and `.env.development` values baked in by the build.
- [ ] **Step 3: Deep-link check.**
  - Sign in. Open a game, a player stats page and a team page.
  - Copy each URL into a new tab and also refresh it. Each page must load the same screen; none may return a 404 or a blank page.
  - Also check that `/confirm-email` and `/reset-password` load directly.
  - If a route fails, fix the config (not the app) and repeat.
- [ ] **Step 4: Update `tech-stack.md`** (Cloudflare, wrangler, `build:web`), then commit `chore(web): Cloudflare static-assets config with SPA fallback`.

### Task 6: Manual deploy workflow

**Files:**
- Create: `.github/workflows/deploy.yml`
- Docs: `docs/handbook/testing.md` ("Deploying")

**Required secrets**, which the product owner adds and Task 8's runbook lists:
- `PROD_SUPABASE_URL`
- `PROD_SUPABASE_ANON_KEY`
- `PROD_DB_URL`: the session-pooler connection string with the database password
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

**Workflow, in order:**
1. **Trigger:** `on: workflow_dispatch` with no inputs; it always deploys the tip of `main`. Set `concurrency: deploy-production` with `cancel-in-progress: false`.
2. **Guard (one job, `guard`):**
   - Fail unless `github.ref == 'refs/heads/main'`.
   - Look up the CI run for `github.sha` with `gh run list --workflow ci.yml --commit "$GITHUB_SHA" --json conclusion,status`, using `GH_TOKEN: ${{ github.token }}` and `permissions: actions: read`. Fail unless a run is `completed` with conclusion `success`.
   - Fail if any required secret is empty, naming only the missing secret, never a value.
3. **`migrate` (needs `guard`):**
   - Use `supabase/setup-cli@v1`, version `2.122.0`.
   - Run `supabase db push --db-url "$PROD_DB_URL"`. Never pass `--include-seed`.
4. **`web` (needs `migrate`):**
   - Run `npm ci`.
   - Run `npm run build:web` with `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` from the secrets.
   - Run `npx wrangler deploy`.

- [ ] **Step 1: Write the workflow.**
- [ ] **Step 2: Lint** with `npx --yes @action-validator/cli .github/workflows/deploy.yml`, or `actionlint` if available. Expected: no errors.
- [ ] **Step 3: Dry-run the guard locally.**
  - Put the guard logic in `scripts/deploy-guard.sh`, taking the ref, the CI conclusion and the CI status as arguments, so it can run without GitHub.
  - Run it with three cases: (`refs/heads/feat/x`, `success`, `completed`), (`refs/heads/main`, `failure`, `completed`) and (`refs/heads/main`, `success`, `completed`).
  - Expected: exit 1, exit 1, exit 0.
- [ ] **Step 4: Document** how to deploy (Actions tab → Deploy → Run workflow) and what each guard failure means in `testing.md`. Commit `ci: manual production deploy workflow`.

### Task 7: Nightly backup, restore check and keep-alive Worker

**Files:**
- Create:
  - `.github/workflows/backup.yml`
  - `scripts/restore-backup.sh`
  - `workers/keep-alive/wrangler.jsonc`
  - `workers/keep-alive/index.ts`
  - `workers/keep-alive/ping.ts`
  - `workers/keep-alive/__tests__/ping.test.ts`
- Docs: `docs/handbook/testing.md` ("Restoring a backup"), `docs/handbook/architecture.md` (production topology)

**Interfaces:**
- `ping.ts`: `export async function ping(fetchFn: typeof fetch, env: { SUPABASE_URL: string; SUPABASE_ANON_KEY: string }): Promise<void>`.
  - It sends a GET to `${SUPABASE_URL}/rest/v1/leagues?select=id&limit=1` with the `apikey` and `Authorization: Bearer` headers set to the anon key.
  - It throws `Error('keep-alive failed: <status>')` on any non-2xx response, so Cloudflare logs the failure. RLS returning zero rows still counts as database activity.
- `index.ts`: `export default { scheduled(_e, env, ctx) { ctx.waitUntil(ping(fetch, env)); } }`.
- `workers/keep-alive/wrangler.jsonc`:
  - `name: "mllb-keep-alive"`
  - `triggers: { crons: ["0 12 */3 * *"] }`
  - `vars: { SUPABASE_URL: "" }`. The real value and `SUPABASE_ANON_KEY` are set by the owner with `wrangler secret put`.

**Backup workflow:**
- **Schedule:** `on: schedule: cron "30 7 * * *"` plus `workflow_dispatch`.
- **Steps:**
  - Install `postgresql-client-17` from the PGDG apt repo, matching the server major version.
  - `pg_dump "$PROD_DB_URL" -Fc --schema=public --schema=auth --schema=private -f mllb.dump`. Auth is included so restored accounts still sign in. If the dump hits permission errors on Supabase-owned objects in `auth`, switch that schema to `--data-only` and note it in the runbook.
  - Encrypt with `gpg --batch --symmetric --cipher-algo AES256 --passphrase "$BACKUP_PASSPHRASE" -o mllb-$(date -u +%F).dump.gpg mllb.dump`.
  - Upload the `.gpg` file only, with `actions/upload-artifact@v4` and `retention-days: 30`.
- **Secrets:** `PROD_DB_URL`, `BACKUP_PASSPHRASE`.

**`scripts/restore-backup.sh <file.dump.gpg>`:**
- Decrypt, prompting for the passphrase. Never take it as an argument.
- `supabase db reset --no-seed` on the local stack.
- `pg_restore --data-only --disable-triggers` into `postgresql://postgres:postgres@127.0.0.1:54322/postgres`.
- Print the row counts of `leagues`, `games`, `players` and `auth.users`.

- [ ] **Step 1: Write the failing tests** for `ping` in `ping.test.ts`:
  - It calls the exact URL with both headers.
  - It resolves on 200.
  - It rejects with `keep-alive failed: 503` on 503.
- [ ] **Step 2: Run** `npx jest workers/keep-alive`. Expected: fails.
- [ ] **Step 3: Implement** `ping.ts` and `index.ts`. If the Worker's types break `npx tsc --noEmit`, exclude `workers/` from the root `tsconfig.json` and give the Worker its own minimal `tsconfig.json`.
- [ ] **Step 4: Run** `npx jest workers/keep-alive` and `npx tsc --noEmit`. Expected: both pass.
- [ ] **Step 5: Write `backup.yml` and `restore-backup.sh`.**
- [ ] **Step 6: Local round trip** on the local stack:
  - Run the same `pg_dump` and `gpg` commands against `postgresql://postgres:postgres@127.0.0.1:54322/postgres` with the seed loaded.
  - Run `scripts/restore-backup.sh` on the result.
  - Expected: the printed row counts match the seed's counts from before the dump.
- [ ] **Step 7: Lint** `backup.yml` as in Task 6. Update the docs, then commit `ops: nightly encrypted backup, restore script, keep-alive worker`.

### Task 8: Production runbook and handbook sweep

**Files:**
- Create: `docs/handbook/production.md` (the runbook), linked from the pages table in `docs/handbook/README.md`
- Modify: `.env.example`, `docs/handbook/decisions.md`, `docs/handbook/tech-stack.md`, `docs/handbook/architecture.md`, `docs/handbook/testing.md`, the root `README.md` if it names deploy commands, `docs/HANDOFF.md`

**The runbook covers these steps in order,** each one the product owner runs, with what to click or type and where the value goes. Never include real values.

1. **Create the Supabase Free project** in a US region. Save the database password in a password manager.
2. **Copy values into GitHub secrets.** Copy the project URL and anon key into `PROD_SUPABASE_URL` and `PROD_SUPABASE_ANON_KEY`. Copy the **session pooler** connection string (Connect → Session pooler) into `PROD_DB_URL`.
3. **Set up Cloudflare.** Create the account. Create an API token using the "Edit Cloudflare Workers" template, then copy it and the account ID into `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
4. **Add the backup passphrase.** Choose one, store it offline too, and add it as `BACKUP_PASSPHRASE`.
5. **First deploy.** Run the Deploy workflow. It applies every migration to the empty project, with no seed, and publishes the web app to `mllb-web.<account>.workers.dev`.
6. **Configure Supabase Auth.**
   - Set the site URL to the web URL.
   - Set the redirect URLs to exactly `<web URL>/reset-password` and `<web URL>/confirm-email`, with no `exp://` entries.
   - Turn email confirmation on.
7. **Deploy the keep-alive Worker.**
   - `cd workers/keep-alive`, then `npx wrangler deploy`.
   - Run `npx wrangler secret put SUPABASE_ANON_KEY`, then set `SUPABASE_URL`.
   - Check the first run in the Cloudflare dashboard.
8. **Buy the domain** through the Cloudflare registrar. This step is gated: the steps before it work without it.
9. **Attach the domain.** Attach `app.<domain>` to the `mllb-web` Worker as a custom domain. Update the Supabase site and redirect URLs to the new address.
10. **Set up Resend.** Create the account, verify the domain (Resend lists the DNS records), and create an SMTP key. In Supabase (Auth → SMTP), enter host `smtp.resend.com`, port 465, username `resend`, the key as the password, and sender `no-reply@<domain>`.
11. **Optional super admin.** Run `update public.profiles set is_super_admin = true where id = (select id from auth.users where email = '<your email>');` in the Supabase SQL editor.
12. **Post-deploy checks:**
    - Sign up with a real email and confirm it.
    - Reset a password.
    - Open a game URL directly and refresh it.
    - Watch live updates of a game on two devices.
13. **Restore drill** before the pilot starts. Download last night's backup artifact and run `scripts/restore-backup.sh` locally.
14. **Known risks:**
    - GitHub disables scheduled workflows after 60 days without repo activity. GitHub emails a warning; re-enable the workflow in the Actions tab.
    - Backups exist only in GitHub.
    - The keep-alive relies on Supabase's current pausing rule. If it stops working, the fallback is Supabase Pro.

- [ ] **Step 1: Write `production.md`** and link it from `docs/handbook/README.md`.
- [ ] **Step 2: Update `.env.example`.** Explain that production values live in GitHub secrets, not in a local file, and that `.env.development` stays the local default.
- [ ] **Step 3: Add `decisions.md` entries,** continuing from the highest D-number in the file:
  - Supabase Free with a keep-alive, over Pro, a self-hosted VPS and other hosts.
  - Cloudflare over Vercel (Vercel Hobby forbids commercial use).
  - Workers static assets with the single-page fallback.
  - Manual deploys from `main` after green CI.
  - Encrypted 30-day backups in GitHub artifacts.
  - The keep-alive on a Cloudflare cron, because of GitHub's 60-day auto-disable.
  - Connecting through the session pooler.
  - No seed in production.
- [ ] **Step 4: Update `tech-stack.md`** (production hosting, secrets locations) and `architecture.md` (production topology diagram: browser → Cloudflare Worker, browser → Supabase, keep-alive Worker → Supabase, GitHub Actions → Supabase and Cloudflare). Update `testing.md` and `HANDOFF.md`.
- [ ] **Step 5: Run** `npx jest --maxWorkers=2`, `npx tsc --noEmit` and `npm run lint`. Expected: all pass. `handbook.test.ts` is included.
- [ ] **Step 6: Commit** `docs: production runbook and handbook sweep`.
