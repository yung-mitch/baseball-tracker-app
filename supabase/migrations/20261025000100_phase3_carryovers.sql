-- ============================================================
-- Phase 3, Task 1: database carry-overs from Phase 2 review.
--
--   1. rulesets_update and seasons_update pin league_id, the same way
--      teams_update, players_update and games_update do (a WITH CHECK that
--      compares the new league_id with the stored row's, read through a
--      security definer helper). Before this, someone who is staff in two
--      leagues could move a ruleset or season from one to the other.
--   2. The four legacy trigger functions that predate the function-hygiene
--      convention (set_updated_at, game_events_append_only,
--      games_default_scorer_team, handle_new_user) get a pinned search_path
--      and lose EXECUTE for public, anon and authenticated. Firing a trigger
--      does not check EXECUTE, so nothing that fires them is affected.
--   3. New integrity triggers, in the style of roster_entries_same_league and
--      lineup_slots_team_in_game (security definer so the lookups see the real
--      rows whatever the caller's RLS shows; a missing referenced row is left
--      to the ordinary FK):
--        lineup_slots_player_same_league      lineup player is in the game's league
--        substitutions_players_same_league    player in/out are in the game's league
--        substitutions_team_in_game           substitution team is home or away
--        pitching_appearances_team_in_game    pitching team is home or away
--      All raise 23514 and apply to every role, the service role included.
-- ============================================================

-- ============================================================
-- 1. Pin league_id on rulesets and seasons.
--
-- The policy lookup is a helper, not an inline subquery: an inline subquery
-- would run under the caller's RLS. The helper is stable, so inside a single
-- UPDATE statement it reads the row as it was before the update, which is
-- exactly the "stored league" the new value must equal.
-- ============================================================
create function private.league_of_season(p_season uuid)
returns uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select s.league_id from public.seasons s where s.id = p_season;
$$;

revoke all on function private.league_of_season(uuid) from public, anon;
grant execute on function private.league_of_season(uuid) to authenticated;

drop policy rulesets_update on public.rulesets;
create policy rulesets_update on public.rulesets for update to authenticated
  using (private.is_league_staff(league_id))
  with check (private.is_league_staff(league_id) and league_id = private.league_of_ruleset(id));

drop policy seasons_update on public.seasons;
create policy seasons_update on public.seasons for update to authenticated
  using (private.is_league_staff(league_id))
  with check (private.is_league_staff(league_id) and league_id = private.league_of_season(id));

-- ============================================================
-- 2. Harden the four legacy functions.
-- ============================================================
alter function public.set_updated_at()            set search_path = public, pg_temp;
alter function public.game_events_append_only()   set search_path = public, pg_temp;
alter function public.games_default_scorer_team() set search_path = public, pg_temp;
alter function public.handle_new_user()           set search_path = public, pg_temp;

revoke all on function public.set_updated_at(),
                       public.game_events_append_only(),
                       public.games_default_scorer_team(),
                       public.handle_new_user()
  from public, anon, authenticated;

-- ============================================================
-- 3a. Lineup players belong to the game's league.
-- ============================================================
create function public.lineup_slots_player_same_league()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_game_league   uuid;
  v_player_league uuid;
begin
  select league_id into v_game_league   from public.games   where id = new.game_id;
  select league_id into v_player_league from public.players where id = new.player_id;

  if v_game_league is not null and v_player_league is not null
     and v_game_league <> v_player_league
  then
    raise exception 'lineup player must belong to the same league as the game'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger lineup_slots_player_same_league
  before insert or update on public.lineup_slots
  for each row execute function public.lineup_slots_player_same_league();

-- ============================================================
-- 3b. Substitution players belong to the game's league (player_out_id may be
-- null: a courtesy runner or pitching change replaces no lineup player).
-- ============================================================
create function public.substitutions_players_same_league()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_game_league uuid;
  v_in_league   uuid;
  v_out_league  uuid;
begin
  select league_id into v_game_league from public.games   where id = new.game_id;
  select league_id into v_in_league   from public.players where id = new.player_in_id;
  select league_id into v_out_league  from public.players where id = new.player_out_id;

  if v_game_league is not null
     and ((v_in_league is not null and v_in_league <> v_game_league)
          or (v_out_league is not null and v_out_league <> v_game_league))
  then
    raise exception 'substitution players must belong to the same league as the game'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger substitutions_players_same_league
  before insert or update on public.substitutions
  for each row execute function public.substitutions_players_same_league();

-- ============================================================
-- 3c. Substitution and pitching-appearance teams are the game's own teams.
-- ============================================================
create function public.substitutions_team_in_game()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare g public.games%rowtype;
begin
  select * into g from public.games where id = new.game_id;
  if found and new.team_id not in (g.home_team_id, g.away_team_id) then
    raise exception 'substitution team must be the home or away team of the game'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger substitutions_team_in_game
  before insert or update on public.substitutions
  for each row execute function public.substitutions_team_in_game();

create function public.pitching_appearances_team_in_game()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare g public.games%rowtype;
begin
  select * into g from public.games where id = new.game_id;
  if found and new.team_id not in (g.home_team_id, g.away_team_id) then
    raise exception 'pitching appearance team must be the home or away team of the game'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger pitching_appearances_team_in_game
  before insert or update on public.pitching_appearances
  for each row execute function public.pitching_appearances_team_in_game();

-- Trigger functions are never called directly; firing a trigger does not
-- check EXECUTE.
revoke all on function public.lineup_slots_player_same_league(),
                       public.substitutions_players_same_league(),
                       public.substitutions_team_in_game(),
                       public.pitching_appearances_team_in_game()
  from public, anon, authenticated;
