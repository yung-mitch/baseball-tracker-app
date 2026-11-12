# Web pilot hosting: design

Date: 2026-11-12
Status: approved by the product owner, 2026-11-12

## Intent

Put the existing app on the internet as a **web prototype** so a small pilot can use it for real, and do it without getting pulled into deployment work. The point of the pilot is to prove usability before spending time and money on native apps. The parked [EAS and ads spec](2026-11-12-eas-and-ads-design.md) waits on what this pilot shows.

## Who and how big

- The same personas as today: league owners, scorers and viewers.
- The product owner's own league or one or two known leagues: roughly **10 to 50 people**.
- Scorers use phone browsers in the stands; viewers check from anywhere.

## Goals

1. A production Supabase project the web app talks to, holding real pilot data.
2. The web build served from a public URL on the product owner's own domain.
3. Real sign-up confirmation, sign-in and password-reset emails reach pilot users, and both email links work in the web app.
4. The database never pauses for inactivity during the pilot.
5. A nightly backup exists that can restore the database.
6. Production changes only when the product owner chooses to deploy.
7. Monthly running cost **$10 or less** (target: $0 per month plus a domain).

## Non-goals

- Native builds, EAS, app stores, ads (parked spec).
- Supabase Pro, point-in-time recovery, high availability.
- Staging environment. The local Docker stack stays the place to test.
- Fixing the at-the-field phone-browser risks below. This spec only names them so the pilot watches for them.
- Monitoring, alerting and analytics beyond what the free tiers give.

## Anti-goals (failure even if it works)

- A deploy that runs because a branch was merged. Deploys are manual.
- Demo or seed data (`supabase/seed.sql`) in production.
- Secrets or production keys committed to the repo.
- A backup that holds user data unencrypted, or one nobody has ever restored.
- The web app pointing at production from a developer's local run by accident.
- Code changes to the app's data layer to suit the host. The app keeps using Supabase Auth, PostgREST and Realtime as it does today. (The one planned app change is the sign-up confirmation link below.)

## Decisions (made with the product owner)

| Topic | Decision |
|---|---|
| Backend | **Supabase Free plan**, one project. Chosen over Supabase Pro ($25/mo, over budget), self-hosted Supabase on a VPS (~$6-9/mo but the product owner owns updates, TLS, backups and security) and other Postgres hosts (would need Auth, the API layer and Realtime replaced). |
| Pausing | A scheduled **keep-alive** job runs a small real query every few days. |
| Backups | A **nightly `pg_dump`**, encrypted, stored as a GitHub Actions artifact. |
| Web hosting | **Cloudflare** (Pages, or Workers static assets, whichever Cloudflare currently recommends for a static site). Chosen over Vercel because Vercel's free Hobby plan forbids commercial use, and the app is meant to carry ads later. |
| Domain | A domain the product owner buys, ideally through Cloudflare's registrar. It serves the web app and the email sender, and later the privacy policy and `app-ads.txt`. |
| Email | **Resend** free tier as Supabase Auth's custom SMTP, sending from the domain. Supabase's built-in email only reaches the project's own team, so real users need custom SMTP. |
| Deploys | **Manual.** |

### Calls made by Claude (not discussed in detail; product owner may object)

- **Manual deploy is a one-click GitHub Actions workflow** (`workflow_dispatch`), not commands on a laptop. It applies pending migrations first, then builds and publishes the web app. Production secrets live in GitHub Actions secrets, not on a developer machine.
- **Backup details:** encrypted with a passphrase held in GitHub secrets (and by the product owner offline), kept **30 days**. The repo is private, but the dump holds personal data, so it is encrypted anyway.
- **Keep-alive:** runs every 3 days, so one missed run does not let the project pause. (Where it runs: see "Calls made after the builder check".)
- **Region:** the Supabase region closest to the pilot leagues (US).
- **Auth settings in production:** email confirmation **on**; the redirect allow-list holds only the production web URL; no `exp://` URLs.
- **First users:** no special bootstrap. Any signed-in user can create a league today (D-13). If a super admin is needed, it is set by a one-off SQL statement documented in the handbook, not by a migration.

### Calls made after the builder check

- **URL layout:** the web app lives at **`app.<domain>`**; the apex stays free for a later landing, privacy-policy and `app-ads.txt` site, so the app URL (and the Auth redirect config) never has to move. Email sends from the apex domain.
- **The domain is not bought yet.** The plan has a gate: everything up to Auth redirects, Resend verification and the custom domain can be built and tested against the Cloudflare default URL, then switched once the domain exists.
- **Who does the account steps:** the builder writes code (workflows, config, host rules) plus a step-by-step **runbook** in the handbook. The product owner runs the dashboard steps (creating the Supabase, Cloudflare and Resend projects, entering keys, adding GitHub secrets). Claude never types or holds production keys.
- **Bootstrap:** the first migration push to the empty production project is the deploy workflow's first run, so there is no separate bootstrap step.
- **Connecting from GitHub runners:** the Free plan's direct database host is IPv6-only and GitHub's hosted runners lack IPv6. Migrations and `pg_dump` connect through Supabase's **session pooler** with the database password as the secret.
- **Keep-alive runs on a Cloudflare Worker cron trigger, not GitHub Actions.** GitHub disables scheduled workflows after 60 days without repo activity, which would silently stop the keep-alive in the off-season. The backup workflow stays on GitHub. If GitHub disables it, GitHub emails a warning first, and in a quiet off-season there's little new data to lose. That's an accepted risk, noted in the runbook.
- **Backups only in GitHub** (private repo, confirmed): accepted at pilot scale. The passphrase is also held offline by the product owner.
- **Deploys only from `main`**, and only from a commit whose CI run passed. The workflow checks this and refuses otherwise.
- **Super admin:** optional. If wanted, it's the product owner's own account, set by a SQL statement the runbook supplies and the owner runs in the Supabase SQL editor.

## Design

### Production backend

- Create one Supabase Free project. Apply every migration in `supabase/migrations/` with the Supabase CLI. Do **not** run the seed.
- Configure Auth: site URL and redirect URLs set to the production web URL, email confirmation on, custom SMTP pointing at Resend, and email templates checked so links land on the web app's existing reset and confirm routes.
- The anon key and URL go to the web build at build time (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`). The service-role key and database password are used only by CI jobs (deploy, backup), never by the app.

### Web app

- Build with the existing static web export (`app.json` → `web.output: "static"`) and publish to Cloudflare.
- **Risk to check first:** dynamic routes (`game/[id]`, `stats/player/[id]`, `rosters/team/[id]`, and others) must load when opened directly or refreshed, not only when reached by navigation. The builder confirms how Expo SDK 57's static export handles them and configures the host's fallback/redirect rules so deep links and refreshes work. Reading https://docs.expo.dev/versions/v57.0.0/ first is required (`AGENTS.md`).
- The production domain is attached to the Cloudflare project with HTTPS.

### Sign-up email confirmation (app change)

Product owner decision: email confirmation is **on**, and the app gains support for the confirmation link. Today the app handles only the password-reset link (`/reset-password`, PKCE code exchange in `src/lib/recovery-links.ts`); `signUp` passes no redirect URL, and no route handles a confirmation link.

- `signUp` passes an `emailRedirectTo` built the same way as `passwordResetRedirectUrl()` (production web URL on web; the app scheme on native, so the change also works when native returns).
- A route receives the confirmation link, exchanges the PKCE code for a session (reusing the recovery-links handling where it fits), and lands the user in the normal signed-in flow (onboarding if they have no league).
- After sign-up, the screen tells the user to check their email instead of assuming they are signed in. Expired, used or invalid links show a clear message and a way to resend the confirmation email.
- Local stack: `supabase/config.toml` keeps confirmations **off** for development unless the builder finds it simpler to test with Mailpit; either way, the flow is tested locally with Mailpit at least once.
- Tests follow the existing `auth.test.tsx` / `recovery-links.test.ts` patterns. Handbook: `architecture.md` (auth flow), a decision entry, and the manual check in `testing.md`.

### Deploy workflow (manual)

A GitHub Actions workflow started by hand:

1. Check out the chosen ref (default `main`).
2. Run the existing checks (tests, types, lint), or require that CI passed on that commit; builder's call.
3. Apply pending migrations to production (`supabase db push`), stopping the deploy if it fails.
4. Build the web app with production env values and publish it to Cloudflare.

Migrations go before the web build, so the new web code never runs against an old schema. A migration that breaks the old web code briefly is accepted at pilot scale.

### Keep-alive and backup workflows

- **Keep-alive:** a Cloudflare Worker cron trigger every 3 days; runs one cheap read through the production API.
- **Backup:** scheduled nightly; `pg_dump` of the production database, encrypt, upload as an artifact with 30-day retention.
- **Restore is tested once** before the pilot starts: restore a backup into the local Docker stack and check the data. The steps go in `docs/handbook/testing.md`.

### Configuration and secrets

- `.env.example` documents the variables. Local runs keep using `.env.development` (local stack).
- Production values live only in GitHub Actions secrets (Supabase URL, anon key, access token or DB password for migrations and dumps, Cloudflare API token, backup passphrase) and in the Supabase and Cloudflare dashboards.
- `.gitignore` is checked so no production `.env` file can be committed.

### Pilot watch-list (not fixed here)

These are the known risks of scoring in a phone browser at the field. The pilot should watch for them before the native decision:

- poor signal or offline at the field (decision D-4 wants offline support);
- iOS Safari clearing a site's stored data, which signs scorers out;
- the screen sleeping mid-game;
- swipe-back gestures leaving the scoring screen by accident.

### Handbook updates (same change)

- `tech-stack.md`: production hosting (Supabase Free, Cloudflare, Resend), environment variables, secrets locations.
- `architecture.md`: the production topology and the deploy flow.
- `decisions.md`: entries for the backend choice and its rejected alternatives, Cloudflare over Vercel, manual deploys, keep-alive, encrypted 30-day backups, no seed in production.
- `testing.md`: how to deploy, how to restore a backup, and manual post-deploy checks (sign up with a real email, reset a password, open a deep link directly, live game updates).
- Root `README.md` if it names deploy commands.
- `docs/HANDOFF.md` if the build status changes.

## What the product owner provides

1. **A domain** (about $10-15/yr). Buying it through Cloudflare keeps DNS in one place.
2. **Supabase account** (free) and permission to create the production project in it.
3. **Cloudflare account** (free).
4. **Resend account** (free), with the domain verified (DNS records the builder will list).
5. A **backup passphrase**, kept somewhere safe offline.
6. Adding the secrets to the GitHub repo's Actions settings when the builder lists them. The builder never handles the production keys in chat.

## Known limits

- Supabase Free: 500 MB database, a small shared CPU, 5 GB egress, 200 concurrent Realtime connections. Comfortable for 50 people.
- Supabase may change free-tier pausing rules; if the keep-alive stops working, the fallback is Supabase Pro.
- Backups are daily, so up to a day of data can be lost.
- Moving to Pro later is a plan change on the same project, not a migration.

## Left to the builder

- Cloudflare Pages vs Workers static assets, and the fallback rules for deep links.
- Workflow file names and structure.
- Whether the deploy workflow reruns checks or relies on CI having passed.
- The exact keep-alive query and backup encryption tool.
- Resend DNS record details.
