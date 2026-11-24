# MLLB portfolio pack

Last verified: 2026-11-24 against e89ba61

Supporting material for presenting MLLB (Major Little League Baseball) as a portfolio project. It is written for a reader who has never seen the app.

| Document | What it is for |
|---|---|
| This page | The one-page case study: problem, solution, approach, results, what I would do next |
| [Persona briefs](personas.md) | Who it is for: owner, scorer, viewer, coach, and the operator |
| [Feature breakdown](features.md) | What it does, by job, with the mechanism behind each feature |
| [Storyboards and screen map](storyboards.md) | Five user journeys told with real screens, and how the screens connect |
| [Entity-relationship diagrams](erd.md) | The data model as three small diagrams, and why it is shaped this way |
| [`images/`](images) | The screenshots (390 by 844, light theme, demo league) |

For depth behind any claim, the [handbook](../handbook/README.md) has the architecture, the decision log (160+ entries), the permissions matrix and the test strategy.

## Case study

### The problem

Youth baseball leagues run on volunteers and paper. A parent keeps score in a paper scorebook, one per team, pitch by pitch. The books are hard to read and easy to lose, and nobody else can see them. Standings, season stats and the pitch-count rules that protect young arms (how many pitches a child may throw, and how many days of rest follow) all get worked out by hand afterwards.

### The solution

A phone app, on iOS, Android and the web from one codebase, that replaces the paper book for the **whole league**: the scorer records every pitch and play, everyone in the league sees the same data live, and each person can change only what their role allows.

### My role and approach

Product owner and designer working with an AI coding assistant, with the **handbook and decision log as the shared memory**. Work moved in specified phases (spec, plan, build, review); every change updated the handbook in the same commit, and a test fails if the schema and its documentation drift apart.

### Key design decisions

| Decision | Why |
|---|---|
| **The database is the authority** | Rules live in Postgres (row-level security, guard triggers, scoring functions), not in the app. A modified client cannot score a game it should not, or let a tired pitcher back on the mound. |
| **A game is an append-only event log; stats are views** | Undo never destroys data, live viewing is the same log, and no statistic can disagree with the plays. |
| **Three roles, not twelve** | The first design had organizations, team managers and billing. Building it showed it was too heavy for a volunteer league, so I cut it back to owner, scorer and viewer (D-86). |
| **Rules frozen onto each game** | Changing the league rules never rewrites a game already played. |
| **The server computes the game state** | The phone only displays count, outs and score, which keeps two scorers or a flaky connection from disagreeing. |
| **Plan for scoring with no roster** | A scorer can type an opponent's name, score against placeholders, and credit the real players later (D-88 to D-95, D-155). |

### What is built

- 26 tables, 24 statistics views, and the scoring, league and invite functions in the database
- 52 pgTAP database test files, Jest tests for the app, a handbook drift test, and CI on every pull request
- Five role-aware tabs and about 60 screens, with standard, dark and high-contrast themes
- A hosted web build on Cloudflare over a hosted Supabase project, with nightly encrypted backups
- A one-command demo league (two seasons, 84 games, scored through the real functions) for presentations

### Evidence to show

| Claim | Show |
|---|---|
| Scoring is fast and forgiving | [Journey 2](storyboards.md#journey-2-sam-scores-a-game-scorer) |
| The system protects children | [Pitch rules](features.md#4-protect-the-kids-pitch-rules) and [Pitcher availability](images/43-pitcher-availability.png) |
| Permissions are real, not cosmetic | [Permissions matrix](../handbook/permissions.md) and the [owner, scorer, viewer comparison](storyboards.md#one-role-three-views-of-the-same-game) |
| Stats are trustworthy | [ERD: events to statistics](erd.md#from-events-to-statistics) |
| I made and recorded trade-offs | [Decision log](../handbook/decisions.md) |

### Honest limits

- The personas are design composites, not interview findings, and there has been no formal usability testing.
- The demo seed takes about 13 minutes to load because each pitch costs 70 to 100 ms in the database; speeding it up is tracked as GitHub issue 8.
- Earned runs use a simplified rule and say so on screen ("ER*").
- Email invites need the hosted environment; locally the app offers codes, links and QR codes.

### What I would do next

1. Speed up pitch recording so large leagues and the demo load quickly.
2. Usability-test the scoring screens with real volunteer scorers.
3. Spray charts from the stored hit locations, which the data already supports.
4. A real pilot league using the hosted web app, then iterate on what they ask for.

## Regenerating the screenshots

1. `npx supabase db reset`, then `npm run seed:demo` (about 13 minutes).
2. `npx expo start --web`, open it in a 390 pixel wide window set to the light theme.
3. Sign in with the demo logins in [Testing](../handbook/testing.md#demo-data) (password `devtest123`).

## Sources

- `docs/handbook/`: the facts these pages summarise
- `src/app/`, `supabase/migrations/`: the code and schema
