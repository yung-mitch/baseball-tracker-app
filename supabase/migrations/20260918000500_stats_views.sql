-- ============================================================
-- Derived statistics: the app's entire read surface.
--
-- Nothing here is stored. Every number is recomputed from the event spine,
-- so an undo (game_events.undone_at) is felt immediately and identically by
-- every statistic. Each view below therefore filters `undone_at is null`.
--
-- SECURITY: every view is declared `security_invoker = true`. Views created
-- by `postgres` otherwise execute with the owner's privileges, which bypasses
-- row level security on the underlying tables — one authenticated user would
-- read every other owner's box scores through these views. With
-- security_invoker the per-table `owner_id = auth.uid()` policies from
-- migrations 0100-0400 apply to view reads exactly as they do to table reads.
--
-- Terminal plate-appearance results that are NOT batting events:
--   'inning_ended'            the PA was abandoned because the third out was
--                             made on the bases mid-count. Official scoring
--                             charges neither a plate appearance nor an at bat.
--   'strikeout_dropped_third' IS a real at bat and a real strikeout for both
--                             batter and pitcher; it is NOT a hit and NOT an
--                             on-base event, even though the batter reached.
-- ============================================================

-- ============================================================
-- Which plate appearances count toward statistics?
--
-- Defined ONCE, here, and selected from by v_batting_stats, v_pitching_stats
-- and v_linescore. It guarantees exactly three things: the plate appearance is
-- complete, its START event is not undone, and its RESULT event is either
-- absent or not undone. The result join is a LEFT join because result_event_id
-- is nullable (`on delete set null`) even where is_complete is true, and an
-- inner join would silently drop those rows.
--
-- This view exists because that predicate used to be written out three times
-- and the copies disagreed: two gated on the start event, one on the result
-- event. Undoing only the result event — "undo the last play", the commonest
-- undo in real scoring — therefore left the batting line counting a hit the
-- linescore had already dropped. One definition cannot drift from itself.
--
-- Anything reading plate appearances FOR STATISTICS must come through here.
-- Read public.plate_appearances directly only to inspect the raw scorebook.
-- ============================================================

create view public.v_scored_plate_appearances with (security_invoker = true) as
select pa.*
from public.plate_appearances pa
join public.game_events se on se.id = pa.start_event_id and se.undone_at is null
left join public.game_events re on re.id = pa.result_event_id
where pa.is_complete
  and (re.id is null or re.undone_at is null);

-- ============================================================
-- Helper: which pitcher was responsible for each play?
-- Resolved by finding the pitching appearance for the FIELDING team whose
-- entry event precedes the play and whose exit event does not.
--
-- `pitching_appearances_one_active` (unique on (game_id, team_id) where
-- exited_event_id is null) guarantees at most one open appearance per team
-- per game, so this seq window cannot match two appearances at once.
--
-- The join to half_innings below is an INNER join, so an event carrying a null
-- half_inning_id would drop out of this view and out of every pitching
-- aggregate built on it — outs_recorded, ip, r, er, era, whip — silently, with
-- no error and no row.
--
-- That used to be a tolerated failure mode. It no longer is: game_events now
-- carries
--   check (event_type in ('game_start','game_end') or half_inning_id is not null)
-- (20260918000300_event_spine.sql), so an event that could produce a play
-- cannot be written without a half inning in the first place. The silent zero
-- became an insert-time rejection, which is the only point at which anyone can
-- still fix it. The two exempt types are game-level bookends that never carry
-- a play, so the inner join loses nothing real.
--
-- An outer join was never the fix. Without a half inning there is no fielding
-- team, and without a fielding team there is no pitching appearance to match,
-- so the row would come back with a null pitcher_id and be useless to every
-- consumer.
-- ============================================================

create view public.v_play_pitcher with (security_invoker = true) as
select
  pl.id       as play_id,
  pl.owner_id,
  pl.game_id,
  hi.id       as half_inning_id,
  app.pitcher_id
from public.plays pl
join public.game_events e   on e.id = pl.event_id and e.undone_at is null
join public.half_innings hi on hi.id = e.half_inning_id
join public.pitching_appearances app
  on app.game_id = e.game_id
 and app.team_id = hi.fielding_team_id
-- An undone pitching change never happened. If the ENTRY event is undone the
-- appearance attributes nothing at all, so that filter is an inner-join
-- condition. If the EXIT event is undone the pitcher is still in the game, so
-- the window must stay OPEN — that filter therefore belongs in the LEFT JOIN
-- condition, never in the WHERE clause, where it would turn the outer join
-- inner and drop every pitcher who has not yet left.
join public.game_events ent
  on ent.id = app.entered_event_id and ent.undone_at is null
left join public.game_events ex
  on ex.id = app.exited_event_id and ex.undone_at is null
where ent.seq <= e.seq
  and (ex.seq is null or ex.seq > e.seq);

-- ============================================================
-- Batting
--
-- RATE COLUMNS ARE PER GAME AND ARE NOT SUMMABLE. avg, obp, slg and ops are
-- computed from this game's counts alone. A season line means summing the
-- COMPONENT COUNTS — h, ab, bb, hbp, sf, singles, doubles, triples, hr — and
-- recomputing the ratios from those totals. Averaging the per-game averages
-- weights a one-at-bat game the same as a five-at-bat game and yields a
-- plausible-looking wrong number, which is the worst kind.
-- ============================================================

create view public.v_batting_stats with (security_invoker = true) as
with counted as (
  select
    pa.owner_id,
    pa.game_id,
    pa.batter_id as player_id,
    -- 'inning_ended' means the batter never completed his turn at bat: the
    -- third out was made on the bases. No plate appearance is charged.
    count(*) filter (where pa.result is distinct from 'inning_ended')         as pa,
    -- 'strikeout_dropped_third' is deliberately absent from this exclusion
    -- list: reaching on a dropped third strike is still an at bat.
    count(*) filter (where pa.result not in
      ('walk','intentional_walk','hbp','sac_fly','sac_bunt','catcher_interference',
       'inning_ended'))                                                       as ab,
    -- Hits. 'strikeout_dropped_third' is NOT here: the batter reached, but on
    -- the catcher's miss, not on a hit. Keeping it out is also what makes the
    -- OBP formula below correct, since reaching this way is not an on-base
    -- event under official scoring.
    count(*) filter (where pa.result in ('single','double','triple','home_run')) as h,
    count(*) filter (where pa.result = 'single')      as singles,
    count(*) filter (where pa.result = 'double')      as doubles,
    count(*) filter (where pa.result = 'triple')      as triples,
    count(*) filter (where pa.result = 'home_run')    as hr,
    count(*) filter (where pa.result in ('walk','intentional_walk')) as bb,
    count(*) filter (where pa.result = 'hbp')         as hbp,
    count(*) filter (where pa.result in
      ('strikeout_swinging','strikeout_looking','strikeout_dropped_third'))    as k,
    count(*) filter (where pa.result = 'sac_fly')     as sf,
    coalesce(sum(pa.rbi), 0)                          as rbi
  from public.v_scored_plate_appearances pa
  group by pa.owner_id, pa.game_id, pa.batter_id
)
select
  c.*,
  round(c.h::numeric / nullif(c.ab, 0), 3) as avg,
  round((c.h + c.bb + c.hbp)::numeric / nullif(c.ab + c.bb + c.hbp + c.sf, 0), 3) as obp,
  round((c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0), 3) as slg,
  -- OPS = OBP + SLG, but SLG is undefined with zero at bats and NULL + x is
  -- NULL. A youth batter who walks four times has 0 AB and a real .1000 OBP,
  -- and the unguarded sum rendered his OPS blank on the app's main screen —
  -- the one number a parent looks at, missing, for a perfect night.
  -- With no at bats the slugging term contributes nothing, which is 0, not
  -- "unknown": coalesce it and OPS correctly equals OBP.
  -- The outer CASE keeps OPS genuinely NULL only when OBP itself is undefined
  -- (no at bats, no walks, no HBP, no sac flies — nothing to rate at all),
  -- rather than reporting a spurious .000.
  case
    when (c.ab + c.bb + c.hbp + c.sf) = 0 then null
    else round(
      (c.h + c.bb + c.hbp)::numeric / (c.ab + c.bb + c.hbp + c.sf)
      + coalesce(
          (c.singles + 2*c.doubles + 3*c.triples + 4*c.hr)::numeric / nullif(c.ab, 0),
          0), 3)
  end as ops
from counted c;

-- ============================================================
-- Pitching
--
-- RATE COLUMNS ARE PER GAME AND ARE NOT SUMMABLE. era and whip describe this
-- game only. A season ERA is sum(er) * 27 / sum(outs_recorded); a season WHIP
-- is (sum(bb) + sum(h)) / (sum(outs_recorded) / 3.0). Never the average of the
-- per-game figures — one shutout inning would count as much as a nine-inning
-- start.
--
-- NOTE ON EARNED RUNS: official rule 9.16 requires reconstructing the inning as
-- it would have gone without errors. This view does not do that. What it
-- actually implements, exactly:
--
--   A run is UNEARNED if and only if the PLAY ON WHICH THE RUNNER SCORED was
--   itself of play_type 'error', or carried a fielding_credit of credit_type
--   'error'. Nothing else is inspected.
--
-- That is right for the common case and leaves three known gaps, all of which
-- over-count earned runs. They are deviations from official scoring, not bugs
-- to be patched locally:
--
--   1. HOW THE RUNNER REACHED IS NOT CONSIDERED. A runner who reached base on an
--      error and later scores on a clean hit is charged as EARNED. Fixing this
--      needs per-runner responsibility tracking from the moment he reached.
--   2. AN ERROR THAT MERELY EXTENDS AN INNING is invisible here. Runs scored
--      after a third out that should have been made are charged as earned.
--      Fixing this needs the full rule-9.16 inning reconstruction.
--   3. INHERITED RUNNERS ARE CHARGED TO THE WRONG PITCHER. `r` and `er` resolve
--      through v_play_pitcher, which answers "who was pitching on the play the
--      run scored on". A reliever is therefore charged with every runner he
--      inherited, and the pitcher who put them on base is charged with none.
--      Official scoring charges the runner to the pitcher responsible for him
--      reaching. Fixing this needs the same per-runner responsibility tracking
--      as gap 1.
--
-- Revisit as one piece of work, not three. Until then, box scores from this view
-- will disagree with an official scorer in exactly these situations.
--
-- TWO PITCHER IDENTITIES FEED THIS VIEW. READ THIS BEFORE CHANGING ANY COLUMN.
--
--   Resolved through plate_appearances.pitcher_id — who the SCOREBOOK records
--   as facing this batter:
--       bf, h, bb, k, pitches
--   Resolved through v_play_pitcher, i.e. pitching_appearances — who was on the
--   mound when this PLAY happened:
--       outs_recorded, ip, r, er, era, whip
--
-- Nothing in the schema forces the two to agree, and they legitimately DISAGREE
-- whenever a pitching change happens MID-PLATE-APPEARANCE: the PA is filed
-- under one pitcher while the play that ends it is attributed to another. Both
-- answers are correct — they are answers to different questions — so this view
-- deliberately does NOT collapse them onto one identity. Deciding which one
-- "wins" is a scoring-semantics decision, not a refactor.
--
-- What it DOES guarantee is that the disagreement never eats a row. The key set
-- below is the UNION of every (owner_id, game_id, pitcher_id) that appears in
-- ANY of the four CTEs, and each CTE is left-joined onto it. So:
--   * a reliever with outs but no completed PA gets a row (bf/h/bb/k = 0),
--     where the old `from batters b left join outs o` produced NO ROW AT ALL;
--   * a pitcher with a PA but no outs gets a row with outs_recorded = 0;
--   * absent contributions read as 0, never NULL and never a missing row.
-- Only era and whip stay NULL, and only where they are mathematically
-- undefined (zero outs recorded), which is the honest answer there.
--
-- Every join below keys on owner_id AS WELL AS (game_id, pitcher_id). Under
-- RLS with a single owner the owner_id is redundant; under service_role, a
-- reporting job, or any future cross-owner read it is not — without it, one
-- owner's outs could be joined onto another owner's plate appearances and
-- reported under the wrong owner_id entirely.
-- ============================================================

create view public.v_pitching_stats with (security_invoker = true) as
with outs as (
  select vpp.owner_id, vpp.game_id, vpp.pitcher_id, sum(pl.outs_recorded) as outs_recorded
  from public.plays pl
  join public.v_play_pitcher vpp on vpp.play_id = pl.id
  group by vpp.owner_id, vpp.game_id, vpp.pitcher_id
),
runs as (
  select
    vpp.owner_id, vpp.game_id, vpp.pitcher_id,
    count(*)                                          as r,
    count(*) filter (where not ra_flag.unearned)      as er
  from public.runner_advances ra
  join public.plays pl on pl.id = ra.play_id
  join public.v_play_pitcher vpp on vpp.play_id = pl.id
  cross join lateral (
    select (pl.play_type = 'error'
            or exists (select 1 from public.fielding_credits fc
                        where fc.play_id = pl.id and fc.credit_type = 'error')) as unearned
  ) ra_flag(unearned)
  where ra.to_base = 4 and not ra.is_out
  group by vpp.owner_id, vpp.game_id, vpp.pitcher_id
),
batters as (
  select
    pa.owner_id, pa.game_id, pa.pitcher_id,
    -- Same reasoning as the batter's PA count: a turn at bat abandoned when the
    -- third out was made on the bases is not a batter faced.
    count(*) filter (where pa.result is distinct from 'inning_ended')          as bf,
    count(*) filter (where pa.result in ('single','double','triple','home_run')) as h,
    count(*) filter (where pa.result in ('walk','intentional_walk'))           as bb,
    -- The pitcher is credited with the strikeout even when a dropped third
    -- strike lets the batter reach first.
    count(*) filter (where pa.result in
      ('strikeout_swinging','strikeout_looking','strikeout_dropped_third'))    as k
  from public.v_scored_plate_appearances pa
  group by pa.owner_id, pa.game_id, pa.pitcher_id
),
pitch_counts as (
  select pa.owner_id, pa.game_id, pa.pitcher_id, count(p.id) as pitches
  from public.pitches p
  join public.plate_appearances pa on pa.id = p.plate_appearance_id
  join public.game_events e on e.id = p.event_id and e.undone_at is null
  group by pa.owner_id, pa.game_id, pa.pitcher_id
),
-- Every pitcher with ANY contribution to this game, from either identity.
-- UNION (not UNION ALL) — the same tuple appears in several CTEs by design.
keys as (
  select owner_id, game_id, pitcher_id from outs
  union
  select owner_id, game_id, pitcher_id from runs
  union
  select owner_id, game_id, pitcher_id from batters
  union
  select owner_id, game_id, pitcher_id from pitch_counts
)
select
  k.owner_id,
  k.game_id,
  k.pitcher_id                                  as player_id,
  coalesce(o.outs_recorded, 0)                  as outs_recorded,
  round(coalesce(o.outs_recorded, 0) / 3.0, 1)  as ip,
  coalesce(b.bf, 0)                             as bf,
  coalesce(b.h, 0)                              as h,
  coalesce(b.bb, 0)                             as bb,
  coalesce(b.k, 0)                              as k,
  coalesce(pc.pitches, 0)                       as pitches,
  coalesce(r.r, 0)                              as r,
  coalesce(r.er, 0)                             as er,
  round(coalesce(r.er, 0) * 27.0 / nullif(coalesce(o.outs_recorded, 0), 0), 2) as era,
  round((coalesce(b.bb, 0) + coalesce(b.h, 0))::numeric
        / nullif(coalesce(o.outs_recorded, 0) / 3.0, 0), 2) as whip
from keys k
left join outs         o  on o.owner_id  = k.owner_id
                         and o.game_id   = k.game_id
                         and o.pitcher_id  = k.pitcher_id
left join runs         r  on r.owner_id  = k.owner_id
                         and r.game_id   = k.game_id
                         and r.pitcher_id  = k.pitcher_id
left join batters      b  on b.owner_id  = k.owner_id
                         and b.game_id   = k.game_id
                         and b.pitcher_id  = k.pitcher_id
left join pitch_counts pc on pc.owner_id = k.owner_id
                         and pc.game_id  = k.game_id
                         and pc.pitcher_id = k.pitcher_id;

-- ============================================================
-- Fielding
--
-- RATE COLUMN IS PER GAME AND IS NOT SUMMABLE. fielding_pct describes this game
-- only. A season figure is sum(po + a) / sum(po + a + e), never the average of
-- the per-game percentages.
-- ============================================================

create view public.v_fielding_stats with (security_invoker = true) as
select
  fc.owner_id,
  pl.game_id,
  fc.player_id,
  fc.position,
  count(*) filter (where fc.credit_type = 'putout') as po,
  count(*) filter (where fc.credit_type = 'assist') as a,
  count(*) filter (where fc.credit_type = 'error')  as e,
  round(
    (count(*) filter (where fc.credit_type in ('putout','assist')))::numeric
    / nullif(count(*), 0), 3) as fielding_pct
from public.fielding_credits fc
join public.plays pl      on pl.id = fc.play_id
join public.game_events ev on ev.id = pl.event_id and ev.undone_at is null
group by fc.owner_id, pl.game_id, fc.player_id, fc.position;

-- ============================================================
-- Linescore
-- ============================================================

-- Each metric is computed in its own lateral. A single flat join would fan out:
-- one play with two runner_advances would duplicate the plate_appearance row
-- and double-count hits.
create view public.v_linescore with (security_invoker = true) as
select
  hi.owner_id,
  hi.game_id,
  hi.inning_number,
  hi.half,
  hi.batting_team_id,
  coalesce(r.runs, 0)    as runs,
  coalesce(h.hits, 0)    as hits,
  coalesce(er.errors, 0) as errors
from public.half_innings hi
left join lateral (
  select count(*) as runs
  from public.game_events e
  join public.plays pl            on pl.event_id = e.id
  join public.runner_advances ra  on ra.play_id = pl.id
  where e.half_inning_id = hi.id and e.undone_at is null
    and ra.to_base = 4 and not ra.is_out
) r on true
left join lateral (
  select count(*) as hits
  from public.v_scored_plate_appearances pa
  where pa.half_inning_id = hi.id
    and pa.result in ('single','double','triple','home_run')
) h on true
left join lateral (
  select count(*) as errors
  from public.game_events e
  join public.plays pl           on pl.event_id = e.id
  join public.fielding_credits fc on fc.play_id = pl.id
  where e.half_inning_id = hi.id and e.undone_at is null
    and fc.credit_type = 'error'
) er on true;

-- ============================================================
-- Pitcher workload — a compliance artifact, not a vanity stat.
-- Most youth leagues mandate pitch limits and required rest days.
-- pitching_appearances stores only the FACT of entering and leaving; the pitch
-- count and the rest ladder are derived here, against the ruleset frozen onto
-- the game.
--
-- ONE ROW PER GAME-DAY AND PITCHER — NOT PER OUTING. This is deliberate and it
-- is the whole point of the view. Youth rest rules key off the pitcher's DAILY
-- pitch total: throw 66 pitches and you sit four days, whether that was one
-- outing or three. The grain therefore has to match the rule being enforced.
--
-- The previous version emitted one row per pitching_appearances row while
-- computing pitches per GAME, so a pitcher who started, came out, and re-entered
-- produced TWO rows each showing the FULL game total — and sum(pitches_thrown)
-- read exactly double. For a compliance artifact, an over-count is not a
-- harmless rounding error: it is an accusation of a violation that never
-- happened, and an under-count on the same mechanism would be worse.
--
-- If per-outing detail is ever wanted (how long was his second stint?), that is
-- a SEPARATE view over pitching_appearances with pitches attributed by event
-- seq window. Do not reintroduce it here by widening the grain — nothing that
-- enforces a daily limit can be allowed to see a pitcher twice in a day.
--
-- game_date falls back to created_at when scheduled_at is null. games.scheduled_at
-- is nullable (a pickup game scored on the spot has no schedule), and taking it
-- straight made game_date AND eligible_to_pitch_on both NULL — so a pitcher who
-- had just thrown 80 pitches showed no eligibility date at all, and the one
-- check this view exists to support silently evaporated for exactly the casual
-- games most likely to skip it.
-- ============================================================

create view public.v_pitcher_workload with (security_invoker = true) as
with appearances as (
  -- Collapse to the (game, pitcher) grain here, BEFORE any pitch counting, so
  -- a re-entering pitcher contributes one key and not one per stint.
  select distinct app.owner_id, app.game_id, app.pitcher_id
  from public.pitching_appearances app
  -- An undone pitching change never happened, so the appearance it created must
  -- not produce a workload row either. Same rule as v_play_pitcher.
  join public.game_events ent
    on ent.id = app.entered_event_id and ent.undone_at is null
)
select
  app.owner_id,
  app.game_id,
  app.pitcher_id,
  coalesce(g.scheduled_at::date, g.created_at::date)   as game_date,
  coalesce(pc.pitches, 0)                  as pitches_thrown,
  coalesce(rest.rest_days, 0)              as rest_days_required,
  (coalesce(g.scheduled_at::date, g.created_at::date)
     + coalesce(rest.rest_days, 0))        as eligible_to_pitch_on
from appearances app
join public.games g on g.id = app.game_id
left join lateral (
  select count(p.id) as pitches
  from public.pitches p
  join public.plate_appearances pa on pa.id = p.plate_appearance_id
  join public.game_events e on e.id = p.event_id and e.undone_at is null
  where pa.game_id = app.game_id and pa.pitcher_id = app.pitcher_id
) pc on true
left join lateral (
  select max((rule->>'rest_days')::int) as rest_days
  -- games.ruleset_snapshot is `jsonb not null` with no shape constraint, so
  -- pitch_count_rest_rules can legally be an object, a string or a number.
  -- jsonb_array_elements throws on anything but an array, and because this is a
  -- view that error would take down EVERY row of v_pitcher_workload — not just
  -- the game with the malformed snapshot. Type-check first and fall back to an
  -- empty ladder, so one bad snapshot costs that game its rest days and nothing
  -- more.
  from jsonb_array_elements(
         case when jsonb_typeof(g.ruleset_snapshot->'pitch_count_rest_rules') = 'array'
              then g.ruleset_snapshot->'pitch_count_rest_rules'
              else '[]'::jsonb
         end) rule
  where (rule->>'min_pitches')::int <= coalesce(pc.pitches, 0)
) rest on true;

-- Views need their own select grant; they are not covered by the table grants.
grant select on public.v_scored_plate_appearances, public.v_play_pitcher,
                public.v_batting_stats, public.v_pitching_stats,
                public.v_fielding_stats, public.v_linescore, public.v_pitcher_workload
  to authenticated;

-- ============================================================
-- FINAL SWEEP: no client role may destroy or lock a table.
--
-- The primary mechanism is the default-privilege revoke at the top of
-- 20260918000100_identity_rules_org.sql, which means nothing created by these
-- migrations ever receives TRUNCATE or MAINTAIN. This statement runs LAST, once
-- every table and view in the schema exists, and re-revokes both against the
-- concrete objects — a backstop for anything created outside that chain (a
-- table made by a different role, a hand-run statement, a future migration that
-- grants too broadly).
--
-- Both privileges are destructive in ways RLS cannot see:
--   TRUNCATE — bypasses row level security entirely and fires no row trigger,
--     so it walks straight past both the owner_id policies and the
--     game_events append-only guard, and `cascade` takes the whole event log
--     with it.
--   MAINTAIN — VACUUM FULL / CLUSTER / REINDEX, each holding an ACCESS
--     EXCLUSIVE lock: a trivially available denial of service.
-- Neither has any legitimate use from a client role. DELETE is not included
-- here because lineup_slots is a deliberate, granted exception; TRUNCATE and
-- MAINTAIN have no exception anywhere.
-- ============================================================
revoke truncate, maintain on all tables in schema public from authenticated, anon;
