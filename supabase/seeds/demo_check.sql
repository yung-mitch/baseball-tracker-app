-- Checks the demo league after supabase/seeds/demo.sql (D-162): raises if anything is off, and
-- prints each team's current-season record. Run by `npm run seed:demo`.
do $$
declare
  v_league uuid;
  v_cur    uuid;
  v_prev   uuid;
  v_count  int;
  v_total  int;
  v_max    int;
  v_min    int;
  r        record;
begin
  select l.id into v_league from public.leagues l where l.name = 'Metro Youth Baseball 12U' and l.deleted_at is null;
  if v_league is null then raise exception 'check: the demo league is missing'; end if;
  select s.id into v_cur from public.seasons s where s.league_id = v_league and s.is_current;
  select s.id into v_prev from public.seasons s where s.league_id = v_league and not s.is_current;

  select count(*) into v_count from public.teams t where t.league_id = v_league and t.kind = 'rostered' and t.deleted_at is null;
  if v_count <> 8 then raise exception 'check: % teams, expected 8', v_count; end if;
  select count(*) into v_count from public.seasons s where s.league_id = v_league and s.deleted_at is null;
  if v_count <> 2 then raise exception 'check: % seasons, expected 2', v_count; end if;
  select count(*) into v_count from public.games g where g.league_id = v_league and g.deleted_at is null;
  if v_count <> 84 then raise exception 'check: % games, expected 84', v_count; end if;

  -- Every player has a name of their own (leaders, search and box scores tell them apart).
  select count(*) - count(distinct (p.first_name, p.last_name)) into v_count
    from public.players p where p.league_id = v_league and p.deleted_at is null;
  if v_count > 0 then raise exception 'check: % players share a name with another', v_count; end if;

  -- Played games.
  select count(*) into v_count from public.games g where g.season_id = v_prev and g.status = 'final';
  if v_count <> 28 then raise exception 'check: % final 2025 games, expected 28', v_count; end if;
  select count(*) into v_count from public.games g where g.season_id = v_cur and g.status = 'final';
  if v_count <> 40 then raise exception 'check: % final 2026 games, expected 40', v_count; end if;

  -- Believable team lines in both seasons.
  for r in
    select s.name as season, t.name, ts.avg, ts.team_era
      from public.v_team_season_stats ts
      join public.teams t on t.id = ts.team_id
      join public.seasons s on s.id = ts.season_id
     where s.league_id = v_league
  loop
    -- Seven to ten games a team is a small sample: chance alone moves an average by about .05.
    if r.avg is null or r.avg < 0.200 or r.avg > 0.330 then
      raise exception 'check: % % batting average % is outside .200 to .330', r.season, r.name, r.avg;
    end if;
    if r.team_era is null or r.team_era < 1.0 or r.team_era > 10.0 then
      raise exception 'check: % % ERA % is outside 1.0 to 10.0', r.season, r.name, r.team_era;
    end if;
  end loop;

  -- No pitcher over the day's maximum.
  select max(pl.pitches) into v_max from public.v_game_pitching_log pl where pl.league_id = v_league;
  if v_max > 85 then raise exception 'check: a pitcher threw % pitches in a game (maximum 85)', v_max; end if;

  -- Standings that are not all tied.
  select max(st.w), min(st.w) into v_max, v_min from public.v_standings st where st.season_id = v_cur;
  if v_max - v_min < 3 then raise exception 'check: 2026 wins range only % to %', v_min, v_max; end if;

  -- Charts have something to show.
  select count(*) filter (where p.zone_x is not null), count(*) into v_count, v_total
    from public.pitches p join public.plate_appearances pa on pa.id = p.plate_appearance_id
   where pa.game_id in (select g.id from public.games g where g.league_id = v_league);
  if v_total = 0 or v_count < v_total * 0.9 then
    raise exception 'check: only % of % pitches have a location', v_count, v_total;
  end if;
  select count(*) into v_count
    from public.plays pl join public.games g on g.id = pl.game_id
   where g.league_id = v_league and pl.batted_ball_type is not null
     and not exists (select 1 from public.hit_locations h where h.play_id = pl.id);
  if v_count > 0 then raise exception 'check: % balls in play have no landing spot', v_count; end if;

  -- The rarer plays happen at least once.
  for r in
    select k.kind, k.n from (values
      ('double play', (select count(*) from public.plate_appearances pa join public.games g on g.id = pa.game_id
                        where g.league_id = v_league and pa.result = 'double_play')),
      ('error',       (select count(*) from public.plate_appearances pa join public.games g on g.id = pa.game_id
                        where g.league_id = v_league and pa.result = 'reached_on_error')),
      ('stolen base', (select coalesce(sum(b.sb), 0) from public.v_season_batting b where b.league_id = v_league)),
      ('caught stealing', (select coalesce(sum(b.cs), 0) from public.v_season_batting b where b.league_id = v_league)),
      ('pitching change', (select count(*) from public.substitutions su join public.games g on g.id = su.game_id
                            where g.league_id = v_league and su.sub_type = 'pitching_change')),
      ('pinch hitter', (select count(*) from public.substitutions su join public.games g on g.id = su.game_id
                         where g.league_id = v_league and su.sub_type = 'pinch_hit'))
    ) as k(kind, n)
  loop
    if r.n = 0 then raise exception 'check: no % in the demo league', r.kind; end if;
  end loop;

  -- Today's games, the archive and the personal touches.
  if not exists (select 1 from public.seasons s where s.id = v_prev and s.archived_at is not null and not s.is_current) then
    raise exception 'check: the 2025 season is not archived';
  end if;
  for r in
    select k.status, k.n, (select count(*) from public.games g where g.season_id = v_cur and g.status = k.status) as got
      from (values ('in_progress', 1), ('postponed', 1), ('cancelled', 1), ('scheduled', 13)) as k(status, n)
  loop
    if r.got <> r.n then raise exception 'check: % % 2026 games, expected %', r.got, r.status, r.n; end if;
  end loop;
  select count(*) into v_count
    from public.games g join public.half_innings h on h.game_id = g.id
   where g.season_id = v_cur and g.status = 'in_progress' and h.inning_number = 4 and h.half = 'top';
  if v_count <> 1 then raise exception 'check: the live game is not in the top of the 4th'; end if;
  select count(*) into v_count from public.league_memberships m join auth.users u on u.id = m.user_id
   where m.league_id = v_league and u.email in ('demo-scorer@example.test', 'demo-viewer@example.test')
     and m.my_team_id is not null;
  if v_count <> 2 then raise exception 'check: the scorer and viewer have no my team'; end if;
  select count(*) into v_count from public.pitcher_watchlist w where w.league_id = v_league;
  if v_count <> 3 then raise exception 'check: % watchlist stars, expected 3', v_count; end if;
  select count(*) into v_count from public.team_default_lineups d where d.league_id = v_league;
  if v_count <> 8 then raise exception 'check: % default lineups, expected 8', v_count; end if;

  for r in
    select t.name, st.w, st.l, st.t, ts.avg, ts.team_era
      from public.v_standings st
      join public.teams t on t.id = st.team_id
      left join public.v_team_season_stats ts on ts.team_id = st.team_id and ts.season_id = st.season_id
     where st.season_id = v_cur
     order by st.rank, t.name
  loop
    raise notice '2026  %  %-%-%  AVG %  ERA %', rpad(r.name, 22), r.w, r.l, r.t, round(r.avg, 3), round(r.team_era, 2);
  end loop;
  for r in
    select g.status, count(*) as n from public.games g where g.season_id = v_cur group by g.status order by g.status
  loop
    raise notice '2026 games %: %', r.status, r.n;
  end loop;
end $$;
