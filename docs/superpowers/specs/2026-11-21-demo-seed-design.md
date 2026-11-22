# Demo seed: a full league with season-long stats

*2026-11-21 · Approved shape, design pending sign-off.*

## Intent

The product owner wants to demo the whole app with stats grounded in full-season data: standings, leaders, player pages, game insights, pitch and spray charts. The current seed (`supabase/seed.sql`) is small on purpose and backs the database tests, so it can't grow into this.

## Goals

- One self-contained demo league that makes every screen look real.
- Stats that read as believable baseball (averages, ERAs, standings), not noise.
- The same data every run (no `random()`, D-79), dates relative to the day it is loaded.
- One command, after `npx supabase db reset`: `npm run seed:demo`.

## Non-goals and anti-goals

- Not loaded by `db reset` and not used by CI: it would slow every run and could break the pgTAP tests that rely on the small seed.
- Not a performance or load test.
- Never runs against the hosted pilot by accident. Seeding the pilot is out of scope; the script refuses a non-local database.
- No real personal data in committed files (handbook rule).

## What it creates

- **League:** "Metro Youth Baseball 12U", six-inning games, the league's normal ruleset.
- **Logins:**
  - Owner (original owner of the league): the address in `DEMO_OWNER_EMAIL` from the git-ignored `.env.local`, falling back to `demo-owner@example.test`. Password `devtest123` locally.
  - Scorer: `demo-scorer@example.test`. Viewer: `demo-viewer@example.test`. Same password.
  - The product owner's own `+` sub-addresses other than the owner one are kept free for demoing invites; the seed never uses them.
- **Teams:** 8 rostered teams of 12 players, each with colours, abbreviation and badge. Each team has a profile (hitting, pitching, defence strengths) and each player a skill level and role (starters, two or three pitchers, bench).
- **Previous season (archived):** about 28 final games, for season comparisons and the archived-season views.
- **Current season:** 14 games per team (56 games): about 40 final, one in progress, one postponed, one cancelled, the rest scheduled over the coming weeks.
- **Inside the games:** every pitch with a location, every ball in play with a landing spot and ball type, strikeouts, walks, hit by pitch, errors, double plays, stolen bases, substitutions and pitcher changes within pitch-count rules, and a few watchlist stars for the owner.

About 4,000 plate appearances and 15,000 pitches.

## Approaches considered

1. **Extend the existing SQL play engine (chosen).** `seed.sql` already plays games through the real RPCs (`start_game`, `record_pitch`, `record_ball_in_play`, `end_game`) from token scripts. A generator writes each game's script from a fixed hash of the game and plate appearance, weighted by the batter's and pitcher's skill. Everything goes through the same checks the app uses, so every view is consistent.
2. **A TypeScript script calling the API as signed-in users.** Same correctness, far slower over HTTP, and a second engine to maintain. Rejected.
3. **Direct inserts or a data dump.** Fast, but bypasses the guards and triggers, so stats views and pitch counts could disagree. Rejected.

## Decided

- Approach 1, local only, separate command, owner address from `.env.local`, scorer and viewer on `@example.test`.
- Size and shape as above.

## Left to the builder

- How the command runs the SQL file against the local database and passes the owner address in (for example a small Node script that refuses any host other than localhost).
- Whether the play-engine helpers move into a shared file both seeds load, or the demo file carries its own.
- The exact skill model and weights, as long as season lines look plausible (team averages roughly .230 to .300, ERAs roughly 2 to 6).
- Player and team names (invented, clearly fictional).

## Handbook

`testing.md` (how to load the demo seed and its logins), `data-model.md` ("Seed data": the demo league), `tech-stack.md` (`DEMO_OWNER_EMAIL`), and a decision entry for keeping it out of `db reset` and CI.
