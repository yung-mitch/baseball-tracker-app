# Simple leagues (v2) — design

Date: 2026-11-04
Branch: `v2/simple-leagues` (from `main` at `b2285ad`; the full model is frozen on `v1/full-organizations`)

## Intent

The likely operator is **a parent** tracking their kid's team. The people watching are other parents and family. Today's model (organizations, three membership layers, invite ladder, billing, scorer-team rules) is built for a league office, not for that parent. This branch is an experiment: trim the platform to what that parent needs, and let them score a game where **only their own team has a roster**.

Success: a parent creates a league, rosters their team, invites family, and scores a game against "Tigers" without building a Tigers roster, and the Tigers then show in the league's teams, standings and stats, gaining detail over repeated games.

## Goals

1. Three roles per league: owner, scorer, viewer. Nothing above the league.
2. Ad-hoc and scheduled games against a **name-only** opponent.
3. Name-only teams build a **light roster** over time from names/jerseys entered while scoring.
4. Keep seasons, schedule, rules, standings, season/career stats, coaching staff (names only), pitch-rest overrides.

## Non-goals

- Organizations, organization accounts/billing, super-admin-specific org behaviour.
- Commissioner / league admin, team-level roles (manager, team admin, team viewer), the invite ladder's caps and the team viewer-invite switch.
- Player transfers (`transfer_player` and its UI).
- Merging duplicate light-roster players (later add-on).
- Preserving existing data: everything is test data.

## Anti-goals

- The opponent-name/jersey control must not crowd the scoring screens. It is optional and never prompted or suggested.
- A parent must never be forced to build an opponent roster to score a game.

## People and roles

- A user may own any number of leagues and be a scorer or viewer in others. One role per user per league.
- **Owner**: everything in the league: settings, rules, seasons, schedule, teams, rosters, members, invites, rest overrides, deleting the league.
- **Original owner**: the league's creator (`leagues.created_by`, or an explicit column). Permanent: cannot be removed, demoted, leave, or have the designation transferred. Other owners can be added and removed freely by owners.
- **Scorer**: scores any game in the league (start, pitches, plays, subs, undo, end, lineups). Can start an **ad-hoc game on demand**, and may create a team **only** through that flow (a new name-only opponent). Cannot schedule games, edit settings/rules/seasons, or edit rosters outside the game flow (except: naming opponent batters, which writes the light roster — see below). Cannot override rest.
- **Viewer**: reads everything in the league, live games included.
- **My team**: each member (any role) may set one optional default team per league; the app opens to that team. Stored on the membership row.
- Super admin (`profiles.is_super_admin`) stays as a platform operator: owner-equivalent in every league. *(Builder call — kept because tests and seed rely on it; drop if it gets in the way.)*

## Invites

- Invite codes stay (`create_invite`, `redeem_invite`, `revoke_invite`), league scope only.
- Issue same level or below: owner → owner, scorer, viewer; scorer → scorer, viewer; viewer → viewer. *(My reading of "anyone can invite down the hierarchy" — to confirm.)*
- Keep the existing basics: expiry, max uses, open-invite limit per creator, never-demote on redeem, code format. Drop the viewer-tier caps and team switch.
- Revoke: the creator or any owner.

## Teams

Two kinds, one `teams` table with a flag (e.g. `is_rostered` or `kind`):

- **Rostered team**: as today (players, roster entries per season, coaching staff).
- **Name-only team**: a name (abbreviation/colours optional). Created by an owner anywhere, or by a scorer from the ad-hoc game flow. Can later be "upgraded" to rostered by an owner simply by adding roster entries *(builder call on whether the flag flips automatically)*.

A league may hold one rostered team (single-team season) or many (whole rec league, one age group). The app treats both the same.

### Light roster

- Opponent batters default to **anonymous lineup slots** ("Batter 3").
- While scoring, the scorer may optionally attach a name and/or jersey to a slot. This creates (or reuses) a player on that name-only team's light roster for the game's season.
- Naming a slot mid-game re-credits **all of that slot's earlier at-bats in the game** to the named player.
- Next game against the same team, light-roster players appear as quick picks for its slots.
- Anonymous at-bats are attributed to hidden **placeholder players** (one per slot per team, or equivalent) so every plate appearance still has a batter. Placeholders count toward team totals but never appear as player rows in stats, leaderboards or directories.
- Opponent pitcher: same pattern — anonymous placeholder pitcher by default, optional name.
- Opponent fielding: a name-only team has no lineup positions, so fielding credits for its defence are team-level (errors counted for the team; putouts/assists not credited to players). If `fielding_credits.player_id` is required, use the placeholder or make it nullable *(builder call)*.

## Games

- **Scheduled games**: owners only. Either team may be name-only.
- **Ad-hoc games**: owners and scorers. Pick each team from the league's teams or type a new name (saved to the league's teams at that moment). Usually that's one rostered team (lineup as today) vs a name-only opponent, but either or both sides may be name-only.
- Rostered vs rostered games keep working as today.
- The scorer-team rule (`scorer_team_id`) goes away: any owner or scorer may score any game.
- Status transitions table stays; "league staff" moves (postpone, cancel, forfeit, reopen, restore) become owner-only; start/end stay with any scorer.
- Lineups: rostered team as today (eligibility from its roster). Name-only team: no saved lineup required; start needs a pitcher only for rostered teams *(builder adjusts `start_game` / `games_start_guard` accordingly)*.

## Rules and pitching

- Rulesets, mercy, regulation innings, end-of-game suggestion unchanged.
- Pitch limits and rest apply to rostered players only; anonymous/light-roster opponent pitchers are not checked.
- Rest overrides kept, **owner only**, with a 1–200 character reason (today's rule with "league staff" → owner).

## Stats and standings

- Show whatever exists. Name-only teams appear in standings and team stats; light-roster players appear in player stats/leaderboards; placeholders never do.
- Standings for name-only teams only reflect games played against tracked teams and may look lopsided; shown as is, no special label *(my call)*.

## Constraints

- Expo SDK 57 — read https://docs.expo.dev/versions/v57.0.0/ before writing app code (AGENTS.md).
- Database stays the authority (RLS, guards, RPC checks); the app's permission mirror only hides controls.
- Build as **new trim migrations** on top of the existing schema (drop org tables/helpers, team memberships, league accounts remnants, transfer RPC; reshape league roles; add team kind, placeholders, light roster, my-team, original owner). Not a squashed baseline. *(My call — keeps the diff with v1 readable and lets pgTAP tests shrink incrementally.)*
- Rebuild `supabase/seed` for the new model (a single-team league and a multi-team league, an owner who is a viewer elsewhere, scorer, viewer).
- pgTAP and Jest suites must pass; tests for removed features are deleted, not skipped.
- `docs/handbook/` updated in the same change (permissions, data model, decisions, architecture as affected); `handbook.test.ts` must pass. Record the trim and its key choices in `decisions.md`.

## Product owner answers after review

- **All-placeholder games are supported.** A game may have two name-only teams, and a league may have no rostered team. Start, pitch rules and stats must handle a game where both sides are placeholders and light-roster players (no pitcher-in-lineup requirement, no rest checks, team-level stats only unless names are entered). The ad-hoc flow lets the scorer pick or type both teams.
- **Only owners touch rosters.** Scorers can't add or edit rostered-team players, including mid-game. A late arrival needs an owner to add them first. Naming opponent slots on a name-only team is the one exception: it writes that team's light roster and is allowed for scorers.

## Calls made after review (designer's, not the product owner's)

- **Opponent batting order**: a name-only team gets placeholder `lineup_slots` rows at game start, so the scoring engine keeps one code path. The scorer sets the slot count at start (default 9) and can add a slot mid-game (rec ball often bats the whole bench). No opponent substitutions or re-entry. Naming a slot just swaps in a player.
- **Light-roster reuse**: a player is reused only by picking from the quick-pick list. Typing creates a new one. One player can't be in two slots of one game (refused). Quick picks draw from every season of that team, and naming creates a roster entry in the game's season.
- **Team names**: unique per league, case-insensitive after trimming. Typing an existing name in the ad-hoc flow selects that team instead of creating a duplicate.
- **Creating leagues**: any signed-in user, no cap. Onboarding's "create organization with league" becomes "create league", and the creator is the original owner. Super admin gets owner rights but is never the original owner.
- **Deleting a league**: out of scope. The existing soft-delete guard stays, narrowed to the original owner. The soft-delete access gap stays a known gap.
- **Removed screens**: Organization screens, team-role UI, Transfer, and the viewer-invite switch are deleted outright. Onboarding is rebuilt around create league / join by code.

## Left to the builder

- Exact column/table names, the team-kind flag shape, placeholder-player mechanics, and how re-crediting is implemented (update PA batter vs event-based).
- Migration slicing and order; which old migrations' objects to drop vs redefine.
- Screen-level UI for the opponent naming control, within the anti-goal above.
- Whether name-only → rostered upgrade is implicit or an explicit action.
