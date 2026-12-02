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
npm run seed:demo        # optional: a full demo league (see "Demo data" below)
npm start                # then press i (iOS), a (Android) or w (web)
```

`.env.development` points the app at the local Supabase stack. `.env.example` is the template for hosted values; keep hosted keys in a git-ignored `.env.local`.

- **Web:** `npm run web`. It uses the local URL as is.
- **iOS simulator:** works with the local URL as is.
- **Android emulator:** the emulator cannot reach the computer's `127.0.0.1`; use `http://10.0.2.2:54321` as the Supabase URL.
- **Physical phone:** use the computer's LAN IP as the Supabase URL (`http://<LAN IP>:54321`), on the same network.

## Seed data

`npx supabase db reset` loads `supabase/seed.sql`, a small fixed script that the database tests rely on. It gives the same data on every reset, scored through the real scoring functions:

- **Riverside Rec 10U**: one full-roster team, the Riverside Rockets, two finished games against name-only opponents and two scheduled ones.
- **Hawks Spring 2026**: a single-team league with one scheduled game.

Every account uses the password `devtest123` and an `@example.test` address. These are local test accounts only.

| Account | Persona |
|---|---|
| `super@` | Super admin |
| `owner@` | Original owner of Riverside Rec 10U |
| `owner2@` | Owner of Riverside Rec 10U |
| `scorer@` | Scorer of Riverside Rec 10U (my team: Rockets) |
| `viewer@` | Viewer of Riverside Rec 10U (my team: Rockets) |
| `solo@` | Owner of Hawks Spring 2026, viewer of Riverside Rec 10U |
| `dev-test1@`, `dev-test2@`, `dev-test3@` | No league; they see onboarding |

### Demo data (optional)

For showing the app off with a full season of stats, load the demo league on top of a fresh reset:

```sh
npx supabase db reset    # start from a clean database
npm run seed:demo        # takes about 15 minutes
```

It adds **Metro Youth Baseball 12U**: 8 teams of 12 players, an archived 2025 season (28 finished games) and the current 2026 season (40 finished games, one in progress, one postponed, one cancelled and 13 still to play). Every game goes through the real scoring functions, so the standings, stat leaders, player pages, pitch charts and spray charts all have data. It gives the same data every time it is loaded, with dates relative to the day you load it.

| Account | Persona |
|---|---|
| `demo-owner@example.test` | Original owner of the demo league |
| `demo-scorer@example.test` | Scorer (my team: the 2026 leaders) |
| `demo-viewer@example.test` | Viewer (my team: the 2026 leaders) |

The password is `devtest123`. To sign in as the owner with your own address instead, put it in `.env.local` (git-ignored) before loading:

```sh
DEMO_OWNER_EMAIL=you+demo@example.com
```

`npm run seed:demo` only ever talks to the local database container, never a hosted one. It refuses to run twice: reset first to load it again or to remove it. It needs the local backend running (`npx supabase start`).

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

## Demo video

A walkthrough of the app in its current state: [watch on YouTube](https://www.youtube.com/watch?v=6xd2i9XtDqw).
