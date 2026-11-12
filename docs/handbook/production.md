# Production runbook

Last verified: 2026-11-12 against d45f489

This page is the step-by-step guide to putting MLLB on the internet as a web pilot and keeping it running. The product owner runs every step. It uses placeholders such as `<web URL>` and `<domain>`; it never contains a real key, password or address, and neither should anything you add. **Claude never handles these keys:** you type them into GitHub, Cloudflare and Supabase yourself.

How the pieces fit is on the [Architecture](architecture.md) page ("Production topology"), the reasons for each choice are in the [Decision log](decisions.md) (D-124 to D-132), and the commands the workflows run are on the [Testing](testing.md) page ("Deploying" and "Restoring a backup").

Steps 1 to 7 work on the free `*.workers.dev` address and need no domain. Step 8 (buying the domain) is the one gated step. Do the steps in order.

## 1. Create the Supabase project

1. Sign in at supabase.com and create a new project on the **Free** plan, in a **US region**.
2. Choose a database password and save it in your password manager. You need it in step 2, and Supabase will not show it again.

## 2. Put the Supabase values in GitHub secrets

In the GitHub repository open **Settings, Secrets and variables, Actions, New repository secret** and add:

| Secret | Where the value comes from |
|---|---|
| `PROD_SUPABASE_URL` | Supabase project, **Project Settings, API**: the project URL. |
| `PROD_SUPABASE_ANON_KEY` | The same page: the `anon` public key. |
| `PROD_DB_URL` | Supabase, **Connect, Session pooler**: the connection string, with your database password in place of the password placeholder. |

Two details matter for `PROD_DB_URL`:
- Use the **session pooler** string, not the direct connection. GitHub's runners reach IPv4 only, and the direct host is IPv6-only on the Free plan (D-130).
- **Percent-encode the password** if it has characters such as `@`, `:`, `/`, `#` or `%` (for example `@` becomes `%40`). The Supabase CLI refuses a URL with an unencoded password. The easiest fix is a password made only of letters and digits.

## 3. Set up Cloudflare

1. Create a Cloudflare account (the Free plan is enough).
2. Create an API token: **My Profile, API Tokens, Create Token**, template **Edit Cloudflare Workers**. Copy the token once; Cloudflare shows it only at creation.
3. Copy your **Account ID** (shown on the Workers and Pages overview page).
4. Add them as the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## 4. Add the backup passphrase

Choose a long passphrase. Store it **offline as well as in a password manager** (printed and kept somewhere safe is fine): without it every backup is unreadable, and nobody can recover it. Add it as the secret `BACKUP_PASSPHRASE`.

## 5. First deploy

1. Open **Actions, Deploy, Run workflow** on `main`. The `guard` job refuses any other branch, and a commit whose CI has not passed.
2. The `migrate` job applies every migration to the empty project, with no seed (D-131). The `web` job builds the app with the production URL and key and publishes it.
3. When it finishes the app is live at `mllb-web.<account>.workers.dev`. This is the `<web URL>` used below.

If `guard` reports `Missing secret: NAME`, add that secret and run it again.

## 6. Configure Supabase Auth

In Supabase, **Authentication, URL Configuration**:

1. Set the **Site URL** to `<web URL>`.
2. Set the **Redirect URLs** to exactly these two and nothing else: `<web URL>/reset-password` and `<web URL>/confirm-email`. Add no `exp://` entry and no wildcard.

Then, under **Authentication, Sign In / Providers, Email**, turn **Confirm email** on.

Until step 10 the project uses Supabase's built-in mailer, which allows only a few emails per hour. That is enough to test, not enough for a pilot.

## 7. Deploy the keep-alive Worker

The Free plan pauses a project after a week without activity. A small Cloudflare Worker (`workers/keep-alive`) queries the project every three days to prevent that (D-128).

1. In a terminal: `cd workers/keep-alive`, then `npx wrangler deploy`. Sign in to Cloudflare in the browser if asked.
2. Run `npx wrangler secret put SUPABASE_ANON_KEY` and paste the anon key when asked.
3. Set `SUPABASE_URL` to the project URL: in the Cloudflare dashboard open **Workers and Pages, mllb-keep-alive, Settings, Variables and Secrets** and edit the value. Do not commit it to `wrangler.jsonc`.
4. Check the first run in the dashboard (**mllb-keep-alive, Logs**) after the next 12:00 UTC trigger. A failing ping is logged as an error.

## 8. Buy the domain

Buy the domain through the Cloudflare registrar (**Domain Registration**). This step is gated on your decision to spend the money; steps 1 to 7 and 13 work without it.

## 9. Attach the domain

1. In Cloudflare open **Workers and Pages, mllb-web, Settings, Domains and Routes, Add, Custom domain** and enter `app.<domain>`.
2. Repeat step 6 with `https://app.<domain>` as the new `<web URL>`: the site URL and the two redirect URLs.

## 10. Set up Resend (email)

1. Create a Resend account and add `<domain>`. Resend lists DNS records; add them in Cloudflare (**DNS, Records**) and wait for Resend to show the domain as verified.
2. Create an **SMTP** API key in Resend and copy it.
3. In Supabase open **Authentication, SMTP Settings**, switch on custom SMTP and enter: host `smtp.resend.com`, port `465`, username `resend`, password the key from the previous step, sender `no-reply@<domain>`.

## 11. Optional: make yourself a super admin

A super admin sees every league (see [Permissions](permissions.md)). After you have signed up, run this in the Supabase **SQL Editor**, replacing the address:

```sql
update public.profiles set is_super_admin = true
where id = (select id from auth.users where email = '<your email>');
```

## 12. Post-deploy checks

- [ ] Sign up with a real email, open the confirmation link and land in the app.
- [ ] Reset a password with a real email.
- [ ] Open a game's URL directly in a browser and refresh it; it must not show a 404.
- [ ] Open a live game on two devices and watch a change on one appear on the other.

## 13. Restore drill

Do this before the pilot starts, so a restore is not tried for the first time in an emergency.

1. After the first nightly run (07:30 UTC), or after running **Actions, Backup, Run workflow**, download the `mllb-backup` artifact and unzip it.
2. Run `bash scripts/restore-backup.sh path/to/mllb-YYYY-MM-DD.dump.gpg` with Docker running (details on the [Testing](testing.md) page, "Restoring a backup").
3. Compare the printed row counts with production.

## 14. Known risks

- **Scheduled workflows switch off.** GitHub disables scheduled workflows after 60 days without repository activity. It emails a warning; re-enable the **Backup** workflow in the Actions tab. The keep-alive runs on Cloudflare, so it is not affected (D-128).
- **Backups live only in GitHub.** They are 30-day encrypted artifacts. If the repository or the account is lost, so are they. Download one now and then and keep it offline with the passphrase (D-129).
- **The keep-alive depends on Supabase's current pausing rule.** If Supabase changes how it decides a project is idle and the project pauses anyway, the fallback is Supabase Pro.

## Sources

- `.github/workflows/deploy.yml`, `.github/workflows/backup.yml`, `scripts/deploy-guard.sh`, `scripts/restore-backup.sh`
- `wrangler.jsonc`, `workers/keep-alive/`
- `.env.example`, `supabase/config.toml`
- `docs/superpowers/specs/2026-11-12-web-pilot-hosting-design.md`
