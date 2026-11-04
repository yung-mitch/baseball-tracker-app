-- ============================================================
-- The seed's shape (supabase/seed.sql; simple leagues v2, Task 6).
--
-- Reads the seeded data, so it needs a fresh `npx supabase db reset`.
-- Writes nothing.
-- ============================================================

begin;
select plan(29);

create function pg_temp.uid(p_email text) returns uuid language sql stable as $$
  select u.id from auth.users u where u.email = p_email;
$$;
create function pg_temp.league(p_name text) returns uuid language sql stable as $$
  select l.id from public.leagues l where l.name = p_name;
$$;
create function pg_temp.team(p_name text) returns uuid language sql stable as $$
  select t.id from public.teams t where t.name = p_name;
$$;

-- People and roles
select set_eq(
  $$select email::text from auth.users$$,
  array['super@example.test','owner@example.test','owner2@example.test','scorer@example.test',
        'viewer@example.test','solo@example.test',
        'dev-test1@example.test','dev-test2@example.test','dev-test3@example.test'],
  'the seed logins');
select ok((select is_super_admin from public.profiles where id = pg_temp.uid('super@example.test')),
  'super@ is a super admin');
select set_eq($$select name::text from public.leagues$$,
  array['Riverside Rec 10U', 'Hawks Spring 2026'], 'two leagues');
select is((select l.created_by from public.leagues l where l.name = 'Riverside Rec 10U'),
  pg_temp.uid('owner@example.test'), 'owner@ is the original owner of Riverside Rec 10U');
select is((select l.created_by from public.leagues l where l.name = 'Hawks Spring 2026'),
  pg_temp.uid('solo@example.test'), 'solo@ is the original owner of Hawks Spring 2026');
select set_eq(
  $$select u.email::text || ' ' || m.role from public.league_memberships m
      join auth.users u on u.id = m.user_id
     where m.league_id = pg_temp.league('Riverside Rec 10U')$$,
  array['owner@example.test owner','owner2@example.test owner','scorer@example.test scorer',
        'viewer@example.test viewer','solo@example.test viewer'],
  'Riverside Rec 10U: two owners, a scorer and two viewers');
select set_eq(
  $$select u.email::text || ' ' || m.role from public.league_memberships m
      join auth.users u on u.id = m.user_id
     where m.league_id = pg_temp.league('Hawks Spring 2026')$$,
  array['solo@example.test owner'], 'Hawks Spring 2026: solo@ alone, an owner');
select is((select count(*)::int from public.league_memberships m
            where m.user_id in (select id from auth.users where email like 'dev-test%')),
  0, 'the dev-test logins have no memberships');
select set_eq(
  $$select u.email::text || ' ' || t.name from public.league_memberships m
      join auth.users u on u.id = m.user_id join public.teams t on t.id = m.my_team_id$$,
  array['scorer@example.test Riverside Rockets', 'viewer@example.test Riverside Rockets'],
  'scorer@ and viewer@ have my team set to the Rockets');

-- Teams
select set_eq(
  $$select t.name::text || ' ' || t.kind from public.teams t where t.league_id = pg_temp.league('Riverside Rec 10U')$$,
  array['Riverside Rockets rostered', 'Cedar Park Cubs name_only', 'Maple Mavericks name_only',
        'Oak Street Owls name_only', 'Pine Hill Panthers name_only'],
  'Riverside: one rostered team and four name-only opponents');
select set_eq(
  $$select t.name::text || ' ' || t.kind from public.teams t where t.league_id = pg_temp.league('Hawks Spring 2026')$$,
  array['Hawks rostered', 'Lakeside name_only'], 'Hawks: one rostered team (a single-team league) and its opponent');
select is((select count(*)::int from public.roster_entries r where r.team_id = pg_temp.team('Riverside Rockets')),
  11, 'the Rockets have 11 players');

-- Games
select set_eq(
  $$select a.name::text || ' ' || g.status from public.games g
      join public.teams a on a.id = g.away_team_id
     where g.league_id = pg_temp.league('Riverside Rec 10U') and g.away_team_id <> pg_temp.team('Riverside Rockets')$$,
  array['Cedar Park Cubs final', 'Maple Mavericks final', 'Oak Street Owls scheduled'],
  'Riverside: two finals and a scheduled game against name-only visitors');
select is((select g.status from public.games g where g.home_team_id = pg_temp.team('Pine Hill Panthers')),
  'scheduled', 'a scheduled game with a name-only home side');
select is((select count(*)::int from public.games g
            where g.status = 'scheduled' and g.scheduled_at > now()),
  3, 'the three scheduled games are in the future');
select is((select count(*)::int from public.games g
            where g.status = 'final' and g.scheduled_at < now()),
  2, 'the two finals are in the past');
select is((select format('%s-%s', home_runs, away_runs) from public.v_game_totals gt
            where gt.away_team_id = pg_temp.team('Cedar Park Cubs')),
  '5-1', 'the Cubs game: Rockets 5, Cubs 1');
select is((select format('%s-%s', home_runs, away_runs) from public.v_game_totals gt
            where gt.away_team_id = pg_temp.team('Maple Mavericks')),
  '1-2', 'the Maple game: Rockets 1, Mavericks 2');

-- The finished game with the Cubs
select set_eq(
  $$select p.first_name || ' ' || p.last_name from public.players p
      join public.lineup_slots s on s.player_id = p.id
     where p.light and s.team_id = pg_temp.team('Cedar Park Cubs')$$,
  array['Lefty Lopez', 'Sam Cho'], 'two Cubs slots are named with light players');
select is((select count(*)::int from public.players where light
            and id in (select player_id from public.roster_entries where team_id = pg_temp.team('Cedar Park Cubs'))),
  2, 'the light players are on the Cubs'' roster');
select cmp_ok((select count(*)::int from public.plate_appearances pa
                 join public.players p on p.id = pa.batter_id
                where p.placeholder_team_id = pg_temp.team('Cedar Park Cubs')), '>', 0,
  'the Cubs still have anonymous (placeholder) at-bats');
select is((select count(*)::int from public.plate_appearances pa
             join public.players p on p.id = pa.batter_id
            where p.light and p.last_name = 'Lopez'), 3,
  'Lefty''s earlier at-bats were re-credited: three in all');
select is((select count(*)::int from public.fielding_credits fc
            where fc.credit_type = 'error' and fc.player_id is null), 1,
  'the Cubs'' defence made one team-level error');

-- Stats views
select is((select count(*)::int from public.v_season_batting b join public.players p on p.id = b.player_id
            where p.placeholder_team_id is not null), 0,
  'no placeholder in v_season_batting');
select is((select count(*)::int from public.v_season_batting b
            where b.team_id = pg_temp.team('Cedar Park Cubs')), 2,
  'the Cubs'' only batting lines are the two named players');
select is((select ab from public.v_team_season_stats ss where ss.team_id = pg_temp.team('Cedar Park Cubs')),
  18, 'the Cubs'' team at-bats include the anonymous ones');
select is((select format('%s-%s', w, l) from public.v_standings s where s.team_id = pg_temp.team('Cedar Park Cubs')),
  '0-1', 'a name-only team has a standings row');

-- Hawks
select is((select count(*)::int from public.roster_entries r where r.team_id = pg_temp.team('Hawks')),
  11, 'the Hawks have 11 players');
select is((select a.name::text from public.games g join public.teams a on a.id = g.away_team_id
            where g.home_team_id = pg_temp.team('Hawks')), 'Lakeside',
  'the Hawks have a scheduled game against the name-only Lakeside');

select * from finish();
rollback;
