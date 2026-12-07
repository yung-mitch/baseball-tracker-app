# Production runbook

Last verified: 2026-11-12 against 38314f1

This page is the step-by-step guide to putting MLLB on the internet as a web pilot and keeping it running. The product owner runs every step. It uses placeholders such as `<web URL>` and `<domain>`; it never contains a real key, password or address, and neither should anything you add. **Claude never handles these keys:** you type them into GitHub, Cloudflare and Supabase yourself.

How the pieces fit is on the [Architecture](architecture.md) page ("Production topology"), the reasons for each choice are in the [Decision log](decisions.md) (D-124 to D-133), and the commands the workflows run are on the [Testing](testing.md) page ("Deploying" and "Restoring a backup").

Steps 1 to 7 work on the free `*.workers.dev` address and need no domain. Step 8 (buying the domain) is the one gated step. Do the steps in order.

## 1. Create the Supabase project

1. Sign in at supabase.com and create a new project on the **Free** plan, in a **US region**.
2. Choose a database password and save it in your password manager. You need it in step 2, and Supabase will not show it again.

## 2. Put the Supabase values in GitHub secrets

First create the Environment that holds every deploy secret (D-133). In the GitHub repository open **Settings, Environments, New environment**, name it `production`, and under **Deployment branches and tags** choose **Selected branches and tags** and add `main`. Then, inside that Environment, use **Add environment secret** (not repository secrets) for each of:

| Secret | Where the value comes from |
|---|---|
| `PROD_SUPABASE_URL` | Supabase project, **Project Settings, API**: the project URL. |
| `PROD_SUPABASE_ANON_KEY` | The same page. Newer projects show **API Keys** with a publishable key and a secret key, plus legacy `anon` and `service_role` keys. Copy the `anon` or publishable public key. Never copy the secret or `service_role` key. The keep-alive (step 7) sends this key as both `apikey` and `Authorization: Bearer`; if a publishable key is rejected as a Bearer token, use the legacy `anon` key. |
| `PROD_DB_URL` | Supabase, **Connect, Session pooler**: the connection string, with your database password in place of the password placeholder. |
| `PROD_PROJECT_REF` | The project's reference id: the `<ref>` in `https://<ref>.supabase.co`. Used to deploy the Edge Function (D-143). |
| `SUPABASE_ACCESS_TOKEN` | supabase.com, **Account, Access Tokens, Generate new token**. Lets the deploy push the Edge Function. Until it and `PROD_PROJECT_REF` are set, the deploy's `functions` job only warns and email invites stay off. |

Two details matter for `PROD_DB_URL`:
- Use the **session pooler** string, not the direct connection. GitHub's runners reach IPv4 only, and the direct host is IPv6-only on the Free plan (D-130).
- **Percent-encode the password** if it has characters such as `@`, `:`, `/`, `#` or `%` (for example `@` becomes `%40`). Otherwise the connection string may be misparsed or fail. The easiest fix is a password made only of letters and digits.

## 3. Set up Cloudflare

1. Create a Cloudflare account (the Free plan is enough).
2. Create an API token: **My Profile, API Tokens, Create Token**, template **Edit Cloudflare Workers**. Copy the token once; Cloudflare shows it only at creation.
3. Copy your **Account ID** (shown on the Workers and Pages overview page).
4. Add them as secrets of the `production` Environment: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
5. A new account may need its `workers.dev` subdomain claimed before a non-interactive `wrangler deploy` works: open **Workers and Pages** once in the dashboard and accept the subdomain prompt.

## 4. Set up the backup repository

Backups run in the private [`yung-mitch/mllb-backups`](https://github.com/yung-mitch/mllb-backups) repository, not this one (D-165). Choose a long passphrase and store it **offline as well as in a password manager** (printed and kept somewhere safe is fine): without it every backup is unreadable, and nobody can recover it. In that repository open **Settings, Secrets and variables, Actions** and add two repository secrets: `PROD_DB_URL` (the same session pooler string as above) and `BACKUP_PASSPHRASE`. Keep the repository private.

## 5. First deploy

1. Open **Actions, Deploy, Run workflow** on `main`. The `guard` job refuses any other branch, and a commit whose CI has not passed.
2. The `migrate` job applies every migration to the empty project, with no seed (D-131). The `web` job builds the app with the production URL and key and publishes it. The `functions` job deploys the `send-invite-emails` Edge Function once `SUPABASE_ACCESS_TOKEN` and `PROD_PROJECT_REF` are set, and only warns before that (see "Email invites" under step 10).
3. When it finishes the app is live at `mllb-web.<account>.workers.dev`. This is the `<web URL>` used below.

If `guard` reports `Missing secret: NAME`, add that secret to the `production` Environment and run it again. A run started from any branch other than `main` is refused by the Environment before any job starts.

## 6. Configure Supabase Auth

In Supabase, **Authentication, URL Configuration**:

1. Set the **Site URL** to `<web URL>`.
2. Set the **Redirect URLs** to exactly these three and nothing else: `<web URL>/reset-password`, `<web URL>/confirm-email` and `<web URL>/sign-in` (the Google / GitHub return, D-135). Add no `exp://` entry and no wildcard.

Then, under **Authentication, Sign In / Providers, Email**, turn **Confirm email** on.

Until step 10 the project uses Supabase's built-in mailer, which allows only a few emails per hour. That is enough to test, not enough for a pilot.

### Google and GitHub sign-in

Both providers send the user back to Supabase first, at the **callback URL** `https://<project-ref>.supabase.co/auth/v1/callback` (shown on each provider's page in Supabase, **Authentication, Sign In / Providers**). Each Supabase project (production, and any other you run) needs its own entries.

**Google**
1. In Google Cloud Console create (or pick) a project, then **APIs and Services, OAuth consent screen**: user type External, app name, support email, logo optional, the privacy policy URL, and the scopes `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile` only. With only these scopes Google does not require app verification. Publish the app (out of "Testing"), or only listed test users can sign in.
2. **Credentials, Create credentials, OAuth client ID**: type Web application; **Authorized JavaScript origins** `<web URL>`; **Authorized redirect URIs** the Supabase callback URL.
3. In Supabase, **Sign In / Providers, Google**: enable it and paste the client ID and secret.

**GitHub**
1. On GitHub, **Settings, Developer settings, OAuth Apps, New OAuth App**: homepage URL `<web URL>`, **Authorization callback URL** the Supabase callback URL.
2. Generate a client secret.
3. In Supabase, **Sign In / Providers, GitHub**: enable it and paste the client ID and secret.

When the domain changes (step 9), update Google's JavaScript origin and GitHub's homepage URL too; the callback URL stays the same.

## 7. Deploy the keep-alive Worker

The Free plan pauses a project after a week without activity. A small Cloudflare Worker (`workers/keep-alive`) queries the project every three days to prevent that (D-128).

1. In a terminal: `cd workers/keep-alive`, then `npx wrangler deploy`. Sign in to Cloudflare in the browser if asked.
2. Run `npx wrangler secret put SUPABASE_ANON_KEY` and paste the anon key when asked.
3. Run `npx wrangler secret put SUPABASE_URL` and paste the project URL. Both are secrets, not `vars`, so a later `wrangler deploy` never wipes them (D-128).
4. Check the first run in the dashboard (**mllb-keep-alive, Logs**) after the next 12:00 UTC trigger. A failing ping is logged as an error.

## 8. Buy the domain

Buy the domain through the Cloudflare registrar (**Domain Registration**). This step is gated on your decision to spend the money; steps 1 to 7 and 13 work without it.

## 9. Attach the domain

1. In Cloudflare open **Workers and Pages, mllb-web, Settings, Domains and Routes, Add, Custom domain** and enter `app.<domain>`.
2. Repeat step 6 with `https://app.<domain>` as the new `<web URL>`: the site URL, the three redirect URLs, and the Google and GitHub app URLs.

## 10. Set up Resend (email)

1. Create a Resend account and add `<domain>`. Resend lists DNS records; add them in Cloudflare (**DNS, Records**) and wait for Resend to show the domain as verified.
2. Create an **SMTP** API key in Resend and copy it.
3. In Supabase open **Authentication, Emails, SMTP Settings**, switch on custom SMTP and enter: host `smtp.resend.com`, port `465`, username `resend`, password the key from the previous step, sender `no-reply@<domain>`.

### Email invites (D-143)

Invite emails go out from the `send-invite-emails` Edge Function through Resend's HTTP API (not SMTP).

1. In Resend create an **API key** with sending access (it can be the same account and domain as above).
2. In Supabase open **Edge Functions, Secrets** (or run `npx supabase secrets set --project-ref <ref> NAME=value`) and add:
   - `RESEND_API_KEY`: the key from step 1;
   - `INVITE_FROM_EMAIL`: the sender, for example `MLLB <no-reply@<domain>>` (a verified Resend domain);
   - `APP_WEB_URL`: the web app's address with no trailing slash, for example `<web URL>`. Invite links are `<APP_WEB_URL>/join?code=…`.
3. Add `PROD_PROJECT_REF` and `SUPABASE_ACCESS_TOKEN` to the `production` Environment (step 2), then run the Deploy workflow: its `functions` job deploys the function.
4. Switch the app's "Invite by email" on (D-149): in GitHub open **Settings, Secrets and variables, Actions, Variables** and add the repository variable `EMAIL_INVITES` with the value `on`, then run the Deploy workflow again. Without it the card says email invites aren't available yet and is disabled. Resend needs a domain you control the DNS of; a `workers.dev` address cannot be verified.

Until all three secrets are set the function answers "Email invites are not set up yet." Code invites and QR codes work without it. Before a domain exists, Resend's test sender only delivers to the Resend account's own address.

## 11. Optional: make yourself a super admin

A super admin sees every league (see [Permissions](permissions.md)). After you have signed up, run this in the Supabase **SQL Editor**, replacing the address:

```sql
update public.profiles set is_super_admin = true
where id = (select id from auth.users where email = '<your email>');
```

## 12. Post-deploy checks

- [ ] Sign up with a real email, open the confirmation link and land in the app.
- [ ] Reset a password with a real email.
- [ ] Sign in with Google and with GitHub; each lands in the app (onboarding for a new account).
- [ ] Send an email invite to yourself; the link opens `/join`, and joining works (see [Testing](testing.md), "Email invites and join links").
- [ ] Open a game's URL directly in a browser and refresh it; it must not show a 404.
- [ ] Open a live game on two devices and watch a change on one appear on the other.

## 13. Restore drill

Do this before the pilot starts, so a restore is not tried for the first time in an emergency.

1. After the first nightly run (07:30 UTC), or after running **Actions, Backup, Run workflow** in the backup repository, download the `mllb-backup` artifact and unzip it.
2. Run `bash scripts/restore-backup.sh path/to/mllb-YYYY-MM-DD.dump.gpg` with Docker running (details on the [Testing](testing.md) page, "Restoring a backup").
3. Compare the printed row counts with production.

## 14. Known risks

- **Scheduled workflows switch off.** GitHub can disable a scheduled workflow after 60 days without repository activity, and the backup repository rarely changes. If it warns by email, re-enable **Backup** in that repository's Actions tab. The keep-alive runs on Cloudflare, so it is not affected (D-128).
- **Backups live only in GitHub.** They are 30-day encrypted artifacts. If the repository or the account is lost, so are they. Download one now and then and keep it offline with the passphrase (D-129).
- **The backup repository must stay private.** Any GitHub user can download a public repository's artifacts, so its workflow fails unless it is private (D-165).
- **The keep-alive depends on Supabase's current pausing rule.** If Supabase changes how it decides a project is idle and the project pauses anyway, the fallback is Supabase Pro.

## Sources

- `.github/workflows/deploy.yml`, `scripts/deploy-guard.sh`, `scripts/restore-backup.sh`
- `wrangler.jsonc`, `workers/keep-alive/`
- `.env.example`, `supabase/config.toml`
- `docs/superpowers/specs/2026-11-12-web-pilot-hosting-design.md`
