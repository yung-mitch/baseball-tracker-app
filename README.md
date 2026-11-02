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

The seed is a fixed script, so every reset gives the same data, all scored through the real scoring RPCs. It creates three organizations:

- **Springfield Little League**, with two leagues:
  - **Springfield Majors**: five teams and 12 finals over the past three weeks (one in extra innings, one ended by the mercy rule), a forfeit, a live game in the 1st and a nearly finished one (bottom of the 6th, home down 1, two out, the tying run on second).
  - **Springfield Minors**: two teams, two finals and three scheduled games.
- **Shelbyville Little League**: one league, two teams, two finals.
- **Ogdenville LL**: one league with one team.

Every account uses the password `devtest123` and an `@example.test` address.

| Account | Persona |
|---|---|
| `super@` | Super admin |
| `commish@` | Owner of Springfield Little League (and Majors commissioner) |
| `orgadmin@` | Admin of Springfield Little League (league admin in both leagues) |
| `orgviewer@` | Viewer of Springfield Little League (viewer in both leagues) |
| `leagueadmin@` | League admin of Springfield Majors |
| `viewer@` | Viewer of Springfield Majors |
| `manager.<team>@` (for example `manager.tigers@`) | Team manager (Majors) |
| `scorer.<team>@` (for example `scorer.hawks@`) | Team admin (scorer, Majors) |
| `minors.commish@` | Commissioner of Springfield Minors |
| `mixed@` | Owner of Ogdenville LL, viewer in Shelbyville Majors, commissioner of Springfield Minors |
| `dev-test1@` | Owner of Shelbyville Little League (also a Springfield Majors commissioner) |
| `dev-test2@`, `dev-test3@` | No league; they see onboarding |

Majors teams: tigers, hawks, bears, sharks, eagles.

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
