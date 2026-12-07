# Tech stack

Last verified: 2026-11-12 against d45f489

MLLB is one TypeScript codebase. It runs on iOS, Android and the web, and talks to a Supabase backend. This page lists what we are built on and what each piece is for. The reasons behind the bigger choices are in the [Decision log](decisions.md).

## At a glance

```mermaid
flowchart LR
  subgraph Client["Expo app (iOS, Android, web)"]
    UI["Screens: expo-router + React Native"]
    RQ["React Query cache"]
    SB["supabase-js client"]
    UI --> RQ --> SB
  end
  subgraph Supabase["Supabase (local: Docker via Supabase CLI)"]
    Auth["Auth (GoTrue)"]
    API["PostgREST API"]
    PG[("Postgres 17: RLS policies, RPC functions, stats views")]
    API --> PG
    Auth --> PG
  end
  SB -->|"sign-in, reset (PKCE)"| Auth
  SB -->|"table reads/writes, RPC calls"| API
```

## Client

| Piece | Version | What it's for |
|---|---|---|
| Expo SDK | 57 (`expo ~57.0.30`) | App runtime, build tooling and native modules. **Always read the SDK 57 docs** before using an Expo API: https://docs.expo.dev/versions/v57.0.0/ (required by `AGENTS.md`; APIs changed between SDKs). |
| React Native | 0.86 | Native UI primitives. The web build uses `react-native-web`. |
| React | 19.2, with the **React Compiler** on (`app.json` → `experiments.reactCompiler`) | UI. The compiler memoises for us, so manual `useMemo`/`useCallback` is rarely needed. |
| expo-router | 57 | File-based routing in `src/app/`. Typed routes are on. Uses `Stack.Protected` for auth/onboarding gates and NativeTabs (`expo-router/unstable-native-tabs`) for the tab bar. |
| TanStack React Query | v5 | All server data: fetching, caching, mutations and invalidation. There is no other global store. |
| supabase-js | 2.116 (auth-js 2.116) | Talks to Supabase Auth and the database API. Configured with the **PKCE** auth flow and `detectSessionInUrl: false`; the app handles auth links itself. |
| expo-secure-store + AsyncStorage + aes-js | — | `LargeSecureStore` (`src/lib/supabase.ts`) keeps the session on native. Secure Store caps each value at about 2 KB, so it holds only a random AES-256 key, and the encrypted session lives in AsyncStorage. The web uses supabase-js's default storage. |
| react-native-get-random-values | 1.11 | A secure random source for the AES key and for client-generated UUIDs (`src/lib/ids.ts`). |
| expo-linking | 57 | Builds and receives deep links: the password-reset redirect, and the app scheme `baseballscoringapp`. |
| react-native-svg | 15 | The strike zone, field and diamond graphics used in scoring, the team colour spectrum (D-138) and invite QR codes. |
| qrcode | 1.5 | Builds the module matrix of an invite's QR code; `QrCode` draws it with react-native-svg (D-143). Pure JavaScript, no native code. |
| expo-clipboard | 57 | Copying invite codes. |
| expo-camera | 57 | "Scan QR code" on the join form (D-145): `CameraView` reads QR codes on iOS, Android and the web. Config plugin in `app.json` with the iOS camera text; the camera is only asked for when the scanner opens. |
| expo-font + `@expo-google-fonts/outfit`, `@expo-google-fonts/public-sans` | font 57, Google Fonts 0.4 | The design system's two families (D-81): Outfit (display, weights 600-800) and Public Sans (body, 400-800), bundled from npm and loaded with `useFonts` in the root layout (`src/constants/fonts.ts`). The `expo-font` config plugin is listed in `app.json`. Each weight is its own family on Android, so `ThemedText` maps `fontFamily` plus `fontWeight` to the file (`fontFor` in `theme.ts`). |
| `@expo/vector-icons` | 15 | Material icons on the web tab bar and in-game controls (back, undo, menu, close). Native tabs use the platform symbols. |
| Kept because a peer needs them | matching SDK 57 (screens 4.26, safe-area 5.7, `expo-constants`, `expo-system-ui`) | `expo-router` lists `react-native-screens`, `react-native-safe-area-context` and `expo-constants` as required peers, though nothing in `src/` imports `expo-constants`. `expo-system-ui` makes `app.json` `userInterfaceStyle: automatic` work on Android. Also used: `expo-splash-screen`, `expo-status-bar`. |
| Removed template packages | — | `expo-glass-effect`, `expo-image`, `expo-symbols`, `expo-device`, `@expo/ui`, `expo-web-browser`, `react-native-reanimated`, `react-native-worklets` and `react-native-gesture-handler` were unused. `expo-router` declares reanimated and gesture handler as optional peers (only a drawer navigator needs them, and the app uses none). `expo-router` still installs its own copies of `@expo/ui`, `expo-glass-effect` and `expo-symbols` as dependencies. `expo-font` came back for the design system's fonts. |

## Backend

| Piece | Version | What it's for |
|---|---|---|
| Supabase CLI | 2.122 when last checked, run with `npx supabase`. **Not pinned** in `package.json`, so `npx` may resolve a different version on another machine. | Runs the whole backend locally in Docker; applies migrations, seeds and pgTAP tests; generates TypeScript types. |
| Postgres | 17 (`supabase/config.toml`) | The system of record. **The database is the authority on permissions**: row-level security (RLS) policies, `private.*` helper functions and RPC functions enforce every rule. See [Permissions](permissions.md). |
| Supabase Auth | bundled | Email and password accounts, sign-up, and password reset by email (PKCE). Google and GitHub sign-in on web (OAuth, PKCE; D-135). Email confirmations are off locally. |
| PostgREST | bundled | The HTTP API that supabase-js calls for table access and `rpc()` calls. |
| Edge Functions | bundled (Deno) | `send-invite-emails` (`supabase/functions/`): makes emailed invites as the caller and sends them through Resend (D-143). `verify_jwt` on. Its Deno entry `index.ts` is excluded from the app's `tsc` and lint; the logic in `handler.ts` is checked and tested. |
| Mailpit | bundled (local only) | Catches outgoing auth emails locally: http://127.0.0.1:54324 |

Local ports: API 54321, DB 54322, Studio 54323, Mailpit 54324.

## Tooling and tests

| Tool | What it's for |
|---|---|
| TypeScript 6 (strict) | Type checking: `npx tsc --noEmit`. Path alias `@/` → `src/`. |
| ESLint 9 + `eslint-config-expo` | Linting: `npm run lint`. |
| Jest 29 + `jest-expo` + React Native Testing Library | Unit tests for pure logic and render tests for screens: `npm test`. `jest.setup.js` swaps in the AsyncStorage mock. `jest.timezone-env.js` is a test environment a file can pick in its docblock to run with the process time zone set elsewhere (the schedule tests use `Asia/Tokyo`); it extends `@react-native/jest-preset`'s environment, which is declared as a dev dependency at the version `jest-expo` uses (0.86.3). |
| pgTAP (via `npx supabase test db`) | Database tests in `supabase/tests/`, including the permission matrix for every persona. |
| Wrangler 4 (`wrangler`, pinned) | Cloudflare's CLI. `npm run build:web` exports the static web app to `dist/`; `npx wrangler dev` serves it locally with no account. Production deploys go through the Deploy workflow (the [Testing](testing.md) page, "Deploying"), not a manual `npx wrangler deploy`. |
| Node.js | v24. On Windows, if an MSI upgrade fails (error 1603), install the ZIP build instead. |

How to run all of it is on the [Testing](testing.md) page.

## Generated code

- `src/lib/database.types.ts` is **generated**. Don't edit it by hand. Regenerate it after any migration:
  `npx supabase gen types typescript --local > src/lib/database.types.ts`
- Known gap: the generator can't tell when a function's returned columns can be null. For `league_members`, the corrected type `LeagueMember` (`email`, `league_role` and `display_name` nullable) is defined in `src/lib`. Use that, not the generated row type.

## Environment and configuration

- `DEMO_OWNER_EMAIL` (in the git-ignored `.env.local`, read only by `npm run seed:demo`): the demo league owner's login (D-162). Unset, it is `demo-owner@example.test`. Not an app variable.
- `EXPO_PUBLIC_EMAIL_INVITES=on` switches "Invite by email" on (D-149); the Deploy workflow sets it from the repository variable `EMAIL_INVITES`. Off (unset) by default.
- `.env.development` holds `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` for the local stack. `.env.example` shows the shape. `.gitignore` covers only `.env` and `.env*.local`, so `.env.development` is not ignored: commit it only while it holds the public local demo values (the product owner decides), and keep a hosted project's keys in a git-ignored `.env.local`. **Never commit real project keys.**
- `supabase/config.toml` is the local backend configuration. The auth redirect allow-list holds exact URLs only. Developers add their own LAN or tunnel Expo URL locally and don't commit it. A hosted project must never list `exp://` URLs.
- `app.json`: scheme `baseballscoringapp`, typed routes on, React Compiler on.

## Web hosting

The web app is the static Expo export (`app.json` `web.output: "static"`), served by a **Cloudflare Worker with static assets** (not Pages: it is Cloudflare's current recommendation for new static sites). `wrangler.jsonc` names it `mllb-web`, points `assets.directory` at `./dist` and has no Worker script. `not_found_handling` is `single-page-application`: any path with no pre-rendered HTML file, such as `/game/<uuid>`, gets `index.html`, and expo-router resolves the route on the client. Expo only writes `[id].html` template files for dynamic routes (the app has no `generateStaticParams`), which the asset server never matches to a real id, so the fallback is what makes deep links and refreshes work. `.wrangler/` (local state) is git-ignored.

### Production services and where their secrets live

| Piece | What it is | Where its secrets live |
|---|---|---|
| Supabase Free project | Postgres, Auth, REST and Realtime for production (D-124) | Project URL, anon key and session-pooler URL in secrets of the GitHub `production` Environment (D-133): `PROD_SUPABASE_URL`, `PROD_SUPABASE_ANON_KEY`, `PROD_DB_URL`. The anon key is public by design (it ships in the web bundle); the database URL holds the password. |
| Cloudflare | Hosts `mllb-web` and the keep-alive Worker; later the domain (D-125) | `production` Environment secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`. The keep-alive's URL and anon key are Worker secrets set with `wrangler secret put`. |
| GitHub Actions | `Deploy` (manual) here; `Backup` (nightly) in the private `yung-mitch/mllb-backups` repository (D-165) | The `production` Environment (deployment branches limited to `main`) holds the secrets above. The backup repository has its own `PROD_DB_URL` and `BACKUP_PASSPHRASE` (also stored offline by the owner). |
| Resend | Sends sign-up, reset and other Auth emails from the domain, and invite emails (D-143) | Its SMTP key lives only in Supabase's SMTP settings; the invite function's API key, sender and app URL are Supabase Edge Function secrets (`RESEND_API_KEY`, `INVITE_FROM_EMAIL`, `APP_WEB_URL`). |

No production value is ever written to a file in the repository: `.env.example` is only a template and `.env.development` is the local stack. Setup is in the [Production runbook](production.md).

## Sources

- `package.json`, `app.json`, `tsconfig.json`, `eslint.config.js`, `jest.setup.js`, `jest.timezone-env.js`
- `src/lib/supabase.ts`, `src/lib/query-client.tsx`, `src/lib/ids.ts`
- `supabase/config.toml`
- `wrangler.jsonc`, `workers/keep-alive/`, `.github/workflows/deploy.yml`
