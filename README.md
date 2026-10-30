# MLLB

MLLB ("Major Little League Baseball") is a phone app for running a youth baseball league and scoring its games. It replaces the paper scorebook for the whole league: scorers record every pitch and play, and teams, rosters, schedules, standings, stats and pitch-count rules live in one shared place. It runs on iOS, Android and the web, built with Expo (React Native) and Supabase.

## Requirements

- Node.js 24
- Docker Desktop, running (the whole backend runs in Docker)
- The Supabase CLI, used through `npx supabase`; no separate install

## Run locally

```sh
npm install
npx supabase start       # first run downloads images and takes a few minutes
npx supabase db reset    # applies every migration and supabase/seed.sql
npm start                # then press i (iOS), a (Android) or w (web)
```

`.env.development` points the app at the local Supabase stack. `.env.example` is the template for hosted values; keep hosted keys in a git-ignored `.env.local`.

- **Web:** `npm run web`. It uses the local URL as is.
- **iOS simulator:** works with the local URL as is.
- **Android emulator:** the emulator cannot reach the computer's `127.0.0.1`; use `http://10.0.2.2:54321` as the Supabase URL.
- **Physical phone:** use the computer's LAN IP as the Supabase URL (`http://<LAN IP>:54321`), on the same network.

## Seed logins

The seed creates a demo league with five teams, 11 counted games (finals and a forfeit) so standings and stats have a season of source data, plus two live games (bottom of the 1st, and bottom of the 6th). Every account uses the password `devtest123` and an `@example.test` address.

| Account | Persona |
|---|---|
| `super@` | Super admin |
| `commish@` | Commissioner |
| `leagueadmin@` | League admin |
| `viewer@` | Viewer |
| `manager.<team>@` (for example `manager.tigers@`) | Team manager |
| `scorer.<team>@` (for example `scorer.hawks@`) | Team admin (scorer) |
| `dev-test2@`, `dev-test3@` | No league; they see onboarding |

Teams: tigers, hawks, bears, sharks, eagles.

## Tests

A change is ready when all four are green:

```sh
npx tsc --noEmit        # type check
npm run lint
npm test                # Jest, including the handbook drift check
npx supabase test db    # pgTAP; needs the backend running
```

On low-memory machines, use fewer Jest workers and a larger Node heap for `tsc` and lint:

```sh
npx jest --maxWorkers=2
NODE_OPTIONS=--max-old-space-size=3072 npx tsc --noEmit
```

## CI

`.github/workflows/ci.yml` runs on pull requests to `main` and on pushes to `main` and `feat/**`, with four parallel jobs: `app` (tsc, lint, Jest), `db` (reset and pgTAP), `types` (generated types match `src/lib/database.types.ts`) and `web` (web export). See the Testing page of the handbook for reading failures.

## Project layout

- `src/app/`: expo-router routes (auth, tabs, game, league, new-game, onboarding)
- `src/components/`: UI primitives and screens
- `src/lib/`: pure logic, API wrappers and providers, with tests in `src/lib/__tests__/`
- `src/constants/`, `src/hooks/`: theme and shared hooks
- `supabase/migrations/`: the database schema, functions and policies
- `supabase/tests/`: pgTAP database tests
- `supabase/seed.sql`: demo league and logins
- `docs/handbook/`: the project handbook
- `.github/workflows/`: CI

## Docs

The handbook explains the architecture, tech stack, decision log, data model, permissions and testing: [docs/handbook/README.md](docs/handbook/README.md).
