-- ============================================================
-- Passed balls on the catcher, and pitch locations by pitcher (D-148).
-- Tests: supabase/tests/53_passed_balls_pitch_locations_test.sql.
--
-- 1. public.passed_balls: one row per passed_ball play, naming the catcher
--    who was behind the plate when it was recorded. Written only by the
--    trigger plays_charge_passed_ball (private.charge_passed_ball), which
--    asks private.fielder_at for the fielding team's C at that moment, so a
--    catcher who came in on a defensive change is charged from then on. A
--    name-only defence (fielder_at null) or a lineup with no C gets no row.
--    Undo needs nothing: the views below ignore undone plays.
--    Existing passed balls are charged to the catcher in each game's lineup
--    now (its last catcher): exact for a game with one catcher.
-- 2. public.v_season_passed_balls: PB per season, team and catcher, counted
--    games only (final and forfeited), as v_season_fielding.
-- 3. public.v_pitch_locations: every live pitch with a zone mark, with the
--    pitcher who threw it (v_pitch_pitcher), the batter, the outcome and the
--    count before it, for a pitcher's location chart. Every game status.
-- ============================================================

-- 1. passed_balls ------------------------------------------------------------

create table public.passed_balls (
  play_id    uuid primary key references public.plays(id) on delete cascade,
  game_id    uuid not null references public.games(id) on delete cascade,
  catcher_id uuid not null references public.players(id),
  created_at timestamptz not null default now()
);

create index passed_balls_game_idx on public.passed_balls (game_id);
create index passed_balls_catcher_idx on public.passed_balls (catcher_id);

alter table public.passed_balls enable row level security;

create policy passed_balls_select on public.passed_balls
  for select to authenticated
  using (game_id in (select private.member_game_ids()));

revoke all on table public.passed_balls from public, anon, authenticated;
grant select on table public.passed_balls to authenticated;

create function private.charge_passed_ball()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_team    uuid;
  v_catcher uuid;
begin
  select h.fielding_team_id into v_team
    from public.game_events e
    join public.half_innings h on h.id = e.half_inning_id
   where e.id = new.event_id;
  if v_team is null then
    return null;
  end if;
  v_catcher := private.fielder_at(new.game_id, v_team, 'C');
  if v_catcher is not null then
    insert into public.passed_balls (play_id, game_id, catcher_id)
    values (new.id, new.game_id, v_catcher)
    on conflict (play_id) do nothing;
  end if;
  return null;
end;
$$;

revoke all on function private.charge_passed_ball() from public, anon, authenticated;

create trigger plays_charge_passed_ball
  after insert on public.plays
  for each row when (new.play_type = 'passed_ball')
  execute function private.charge_passed_ball();

-- The passed balls recorded before this migration: the game's catcher now.
insert into public.passed_balls (play_id, game_id, catcher_id)
select p.id, p.game_id, c.catcher_id
  from public.plays p
  join public.game_events e on e.id = p.event_id
  join public.half_innings h on h.id = e.half_inning_id
  cross join lateral (select private.fielder_at(p.game_id, h.fielding_team_id, 'C') as catcher_id) c
 where p.play_type = 'passed_ball'
   and c.catcher_id is not null
on conflict (play_id) do nothing;

-- 2. v_season_passed_balls ---------------------------------------------------

create view public.v_season_passed_balls with (security_invoker = true) as
select
  g.season_id, pt.team_id, pb.catcher_id as player_id, g.league_id,
  count(*)::int as pb
from public.passed_balls pb
join public.plays p on p.id = pb.play_id
join public.game_events e on e.id = p.event_id and e.undone_at is null
join public.games g on g.id = pb.game_id and g.deleted_at is null and g.status in ('final', 'forfeited')
join public.players pl on pl.id = pb.catcher_id and pl.placeholder_team_id is null
join public.v_game_player_team pt on pt.game_id = pb.game_id and pt.player_id = pb.catcher_id
group by g.season_id, pt.team_id, pb.catcher_id, g.league_id;

-- 3. v_pitch_locations -------------------------------------------------------

create view public.v_pitch_locations with (security_invoker = true) as
select
  vp.pitch_id, vp.game_id, g.league_id, g.season_id, g.status as game_status,
  vp.pitcher_id, pa.batter_id, p.outcome, p.zone_x, p.zone_y,
  p.balls_before, p.strikes_before
from public.v_pitch_pitcher vp
join public.pitches p on p.id = vp.pitch_id
join public.plate_appearances pa on pa.id = vp.plate_appearance_id
join public.games g on g.id = vp.game_id and g.deleted_at is null
where vp.pitcher_id is not null
  and p.zone_x is not null
  and p.zone_y is not null;

revoke all on public.v_season_passed_balls, public.v_pitch_locations from public, anon, authenticated;
grant select on public.v_season_passed_balls, public.v_pitch_locations to authenticated;
