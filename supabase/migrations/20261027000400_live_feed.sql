-- ============================================================
-- Phase 5, Task 4: the play-by-play view and Realtime on game events.
-- Tests: supabase/tests/34_live_feed_test.sql.
--
-- 1. v_play_by_play: one row per live (not undone) event of type pa_end,
--    baserunning, substitution, inning_end, game_start or game_end, every
--    game status. Security invoker (the reader's RLS on game_events,
--    games, half_innings, plays and the rest applies, so a member of
--    another league sees no rows), SELECT for authenticated only.
--      inning_number, half, batting_team_id: the event's half inning (null
--        for game_start and game_end);
--      batter_id: the play's plate appearance's batter (null when the play
--        has none: baserunning, and events with no play);
--      pitcher_id: v_play_pitcher for the event's play (the fielding
--        team's pitcher then), null when there is no play;
--      result: the plate appearance's result for pa_end, the play_type for
--        baserunning, the sub_type for substitution, else null;
--      outs_recorded: the play's, 0 when there is no play;
--      runs_scored: the play's runner advances to home not out, 0 when none;
--      fielding: the play's fielding_credits in sequence order, a putout or
--        assist as its scorebook number (1 P .. 9 RF), an error as
--        E<number>, joined with '-'. A credit at the same position as the
--        one just before it is dropped (D-66), so the 2B's putout then
--        assist on a 6-4-3 double play reads once. Null with no credits.
--        Only live plays are rows here, so an undone play's credits (which
--        stay in fielding_credits) never show;
--      player_in_id, player_out_id, new_position: the substitution's;
--      score_home, score_away: running totals after this event, the sum of
--        runs_scored over the game's rows up to and including it, by the
--        batting team.
--
-- 2. Realtime: public.game_events joins the supabase_realtime publication,
--    guarded so a re-run (or a publication that already has it) does not
--    fail. Realtime checks the subscriber's RLS (game_events_select: league
--    members only) before it delivers a change, so the publication shows
--    nobody anything their SELECT would not.
-- ============================================================

create view public.v_play_by_play with (security_invoker = true) as
with rows as (
  select
    e.game_id,
    e.seq,
    e.id                                              as event_id,
    e.event_type,
    hi.inning_number,
    hi.half,
    hi.batting_team_id,
    pa.batter_id,
    pp.pitcher_id,
    case e.event_type
      when 'pa_end'       then pa.result
      when 'baserunning'  then pl.play_type
      when 'substitution' then su.sub_type
    end                                               as result,
    coalesce(pl.outs_recorded, 0)::int                as outs_recorded,
    coalesce(rs.runs, 0)::int                         as runs_scored,
    fd.fielding,
    su.player_in_id,
    su.player_out_id,
    su.new_position,
    g.home_team_id,
    g.away_team_id
  from public.game_events e
  join public.games g on g.id = e.game_id
  left join public.half_innings hi on hi.id = e.half_inning_id
  left join public.plays pl on pl.event_id = e.id
  left join public.plate_appearances pa on pa.id = pl.plate_appearance_id
  left join public.v_play_pitcher pp on pp.play_id = pl.id
  left join public.substitutions su on su.event_id = e.id
  left join lateral (
    select count(*) as runs
      from public.runner_advances ra
     where ra.play_id = pl.id and ra.to_base = 4 and not ra.is_out
  ) rs on true
  left join lateral (
    select string_agg(c.token, '-' order by c.sequence) as fielding
      from (
        select fc.sequence,
               case when fc.credit_type = 'error' then 'E' else '' end
                 || coalesce(array_position(array['P','C','1B','2B','3B','SS','LF','CF','RF'],
                                            fc.position)::text, fc.position) as token,
               coalesce(fc.credit_type <> 'error'
                          and fc.position = lag(fc.position) over (order by fc.sequence)
                          and lag(fc.credit_type) over (order by fc.sequence) <> 'error',
                        false) as repeat
          from public.fielding_credits fc
         where fc.play_id = pl.id
      ) c
     where not c.repeat
  ) fd on true
  where e.undone_at is null
    and e.event_type in ('pa_end', 'baserunning', 'substitution', 'inning_end', 'game_start', 'game_end')
)
select
  r.game_id,
  r.seq,
  r.event_id,
  r.event_type,
  r.inning_number,
  r.half,
  r.batting_team_id,
  r.batter_id,
  r.pitcher_id,
  r.result,
  r.outs_recorded,
  r.runs_scored,
  r.fielding,
  r.player_in_id,
  r.player_out_id,
  r.new_position,
  (sum(case when r.batting_team_id = r.home_team_id then r.runs_scored else 0 end)
     over (partition by r.game_id order by r.seq))::int as score_home,
  (sum(case when r.batting_team_id = r.away_team_id then r.runs_scored else 0 end)
     over (partition by r.game_id order by r.seq))::int as score_away
from rows r;

revoke all on public.v_play_by_play from public, anon, authenticated;
grant select on public.v_play_by_play to authenticated;

-- Realtime: guarded, so re-running this (or a stack whose publication
-- already lists the table) does not fail.
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime'
                    and schemaname = 'public' and tablename = 'game_events') then
    alter publication supabase_realtime add table public.game_events;
  end if;
end $$;
