-- ============================================================
-- The seed's shape (supabase/seed.sql; spec Phase 8, 8.6, G11; D-79).
--
-- Unlike the other files this one reads the seeded data: it runs after
-- `npx supabase db reset` and checks that the seed built what 8.6 asks for.
-- It writes nothing (as postgres, so RLS does not apply).
--
--   organizations, leagues, logins and their roles;
--   the mixed user's three scopes (G5);
--   Springfield Majors: 12 or more finals over the past three weeks, every
--     team in 4 or more, one extra-innings and one mercy final, the variety
--     of plays, the forfeit, the live game in the 1st and the nearly
--     finished game (bottom of the 6th, home down 1, 2 out, tying run on
--     second, read through get_game_state);
--   the pitcher board today: both resting and available pitchers;
--   Springfield Minors and Shelbyville: 2 or more finals each.
-- ============================================================

begin;
select plan(47);

create function pg_temp.uid(p_email text) returns uuid language sql stable as $$
  select u.id from auth.users u where u.email = p_email;
$$;
create function pg_temp.league(p_name text) returns uuid language sql stable as $$
  select l.id from public.leagues l where l.name = p_name and l.deleted_at is null;
$$;
-- Live games of a league, by status.
create function pg_temp.games(p_league text, p_status text) returns setof public.games
language sql stable as $$
  select g.* from public.games g
   where g.league_id = pg_temp.league(p_league) and g.status = p_status and g.deleted_at is null;
$$;
-- A game's runs per side (home, away) and its last inning played (one with
-- a live event: the third out of a half opens the next half's row, so a
-- game ended after the bottom of the 6th already has an empty top of the
-- 7th).
create function pg_temp.score(p_game uuid, out home int, out away int, out last_inning int)
language sql stable as $$
  select coalesce(sum(l.runs) filter (where l.batting_team_id = g.home_team_id), 0)::int,
         coalesce(sum(l.runs) filter (where l.batting_team_id = g.away_team_id), 0)::int,
         (select max(h.inning_number) from public.half_innings h
           where h.game_id = p_game
             and exists (select 1 from public.game_events e
                          where e.half_inning_id = h.id and e.undone_at is null))::int
    from public.games g
    left join public.v_linescore l on l.game_id = g.id
   where g.id = p_game
   group by g.id;
$$;

-- ------------------------------------------------------------
-- Organizations, leagues, logins and roles
-- ------------------------------------------------------------
select set_eq(
  $$select o.name || ' / ' || l.name from public.leagues l
      join public.organizations o on o.id = l.organization_id
     where l.deleted_at is null and o.deleted_at is null$$,
  array['Springfield Little League / Springfield Majors',
        'Springfield Little League / Springfield Minors',
        'Shelbyville Little League / Shelbyville Majors',
        'Ogdenville LL / Ogdenville Rookies'],
  'orgs: three organizations and their four leagues');

select set_eq(
  $$select o.name || ': ' || u.email || ' ' || m.role
      from public.organization_memberships m
      join public.organizations o on o.id = m.organization_id
      join auth.users u on u.id = m.user_id$$,
  array['Springfield Little League: commish@example.test owner',
        'Springfield Little League: orgadmin@example.test admin',
        'Springfield Little League: orgviewer@example.test viewer',
        'Shelbyville Little League: dev-test1@example.test owner',
        'Ogdenville LL: mixed@example.test owner'],
  'orgs: every organization role');

select is((select count(*)::int from public.organization_accounts a
             join public.organizations o on o.id = a.organization_id), 3,
  'orgs: each organization has its account (billing, G7)');

select set_eq(
  $$select u.email from public.profiles p join auth.users u on u.id = p.id where p.is_super_admin$$,
  array['super@example.test'], 'logins: super@ is the only super admin');

select set_eq(
  $$select l.name || ': ' || u.email || ' ' || m.role
      from public.league_memberships m
      join public.leagues l on l.id = m.league_id
      join auth.users u on u.id = m.user_id$$,
  array['Springfield Majors: commish@example.test commissioner',
        'Springfield Majors: dev-test1@example.test commissioner',
        'Springfield Majors: leagueadmin@example.test league_admin',
        'Springfield Majors: viewer@example.test viewer',
        'Springfield Minors: minors.commish@example.test commissioner',
        'Springfield Minors: mixed@example.test commissioner',
        'Shelbyville Majors: dev-test1@example.test commissioner',
        'Shelbyville Majors: mixed@example.test viewer',
        'Ogdenville Rookies: mixed@example.test commissioner'],
  'logins: every direct league role');

select set_eq(
  $$select t.name || ': ' || u.email || ' ' || m.role
      from public.team_memberships m
      join public.teams t on t.id = m.team_id
      join auth.users u on u.id = m.user_id$$,
  array['Tigers: manager.tigers@example.test manager', 'Tigers: scorer.tigers@example.test team_admin',
        'Hawks: manager.hawks@example.test manager',   'Hawks: scorer.hawks@example.test team_admin',
        'Bears: manager.bears@example.test manager',   'Bears: scorer.bears@example.test team_admin',
        'Sharks: manager.sharks@example.test manager', 'Sharks: scorer.sharks@example.test team_admin',
        'Eagles: manager.eagles@example.test manager', 'Eagles: scorer.eagles@example.test team_admin'],
  'logins: every team role (Majors teams only)');

select set_eq(
  $$select u.email from auth.users u$$,
  array['super@example.test', 'commish@example.test', 'orgadmin@example.test', 'orgviewer@example.test',
        'leagueadmin@example.test', 'viewer@example.test', 'minors.commish@example.test',
        'mixed@example.test', 'dev-test1@example.test', 'dev-test2@example.test', 'dev-test3@example.test',
        'manager.tigers@example.test', 'scorer.tigers@example.test',
        'manager.hawks@example.test',  'scorer.hawks@example.test',
        'manager.bears@example.test',  'scorer.bears@example.test',
        'manager.sharks@example.test', 'scorer.sharks@example.test',
        'manager.eagles@example.test', 'scorer.eagles@example.test'],
  'logins: every seed login, and only those');

select is((select count(*)::int from auth.users u
            where u.encrypted_password <> crypt('devtest123', u.encrypted_password)
               or u.email_confirmed_at is null), 0,
  'logins: every login is confirmed and uses devtest123');

-- Effective roles through the organization (D-74).
select is(private.effective_league_role(pg_temp.uid('orgadmin@example.test'), pg_temp.league('Springfield Minors')),
  'league_admin', 'orgs: orgadmin@ acts as league admin in Minors');
select is(private.effective_league_role(pg_temp.uid('orgviewer@example.test'), pg_temp.league('Springfield Majors')),
  'viewer', 'orgs: orgviewer@ acts as viewer in Majors');
select is(private.effective_league_role(pg_temp.uid('commish@example.test'), pg_temp.league('Springfield Minors')),
  'commissioner', 'orgs: commish@ acts as commissioner in Minors (owner)');
select is(private.effective_league_role(pg_temp.uid('dev-test1@example.test'), pg_temp.league('Shelbyville Majors')),
  'commissioner', 'orgs: dev-test1@ runs Shelbyville');

-- ------------------------------------------------------------
-- The mixed user's three scopes (G5)
-- ------------------------------------------------------------
select is(private.effective_league_role(pg_temp.uid('mixed@example.test'), pg_temp.league('Ogdenville Rookies')),
  'commissioner', 'mixed: commissioner of Ogdenville''s league');
select is(private.effective_league_role(pg_temp.uid('mixed@example.test'), pg_temp.league('Shelbyville Majors')),
  'viewer', 'mixed: viewer in Shelbyville''s league');
select is(private.effective_league_role(pg_temp.uid('mixed@example.test'), pg_temp.league('Springfield Minors')),
  'commissioner', 'mixed: commissioner of Springfield Minors');
select is(private.effective_league_role(pg_temp.uid('mixed@example.test'), pg_temp.league('Springfield Majors')),
  null, 'mixed: no role in Springfield Majors');
select is((select count(*)::int from public.organization_memberships m
            join public.organizations o on o.id = m.organization_id
           where m.user_id = pg_temp.uid('mixed@example.test') and o.name <> 'Ogdenville LL'), 0,
  'mixed: no organization role outside Ogdenville');
select is((select count(*)::int from public.teams t where t.league_id = pg_temp.league('Ogdenville Rookies')), 1,
  'mixed: Ogdenville''s league has one team');

-- ------------------------------------------------------------
-- Springfield Majors: the finals
-- ------------------------------------------------------------
select ok((select count(*) from pg_temp.games('Springfield Majors', 'final')) >= 12,
  'majors: 12 or more finals');
select is((select count(*)::int from public.teams t
            where t.league_id = pg_temp.league('Springfield Majors')), 5, 'majors: five teams');
select is(
  (select count(*)::int from public.teams t
    where t.league_id = pg_temp.league('Springfield Majors')
      and (select count(*) from pg_temp.games('Springfield Majors', 'final') g
            where t.id in (g.home_team_id, g.away_team_id)) not between 4 and 5),
  0, 'majors: every team has 4 or 5 finals');
select is(
  (select count(*)::int from pg_temp.games('Springfield Majors', 'final') g
    where g.scheduled_at < now() - interval '21 days' or g.scheduled_at > now()),
  0, 'majors: every final is from the past three weeks');
select ok(
  (select count(distinct (s.home, s.away)) from pg_temp.games('Springfield Majors', 'final') g
     cross join lateral pg_temp.score(g.id) s) >= 8,
  'majors: the scores vary');
select ok(
  exists (select 1 from pg_temp.games('Springfield Majors', 'final') g
            cross join lateral pg_temp.score(g.id) s
           where s.last_inning > 6 and s.home <> s.away),
  'majors: an extra-innings final');
select ok(
  exists (select 1 from pg_temp.games('Springfield Majors', 'final') g
            cross join lateral pg_temp.score(g.id) s
           where s.last_inning < 6 and abs(s.home - s.away) >= 10),
  'majors: a mercy final (10 or more runs, ended before the 6th)');
select is(
  (select count(*)::int from pg_temp.games('Springfield Majors', 'final') g
     cross join lateral pg_temp.score(g.id) s
    where s.home = s.away),
  0, 'majors: no final is tied');

-- Every kind of play, in the finals.
-- Each lists what is missing (null: nothing).
select is(
  (select array_agg(x order by x) from unnest(array[
     'single', 'double', 'triple', 'home_run', 'walk', 'intentional_walk', 'hbp',
     'strikeout_swinging', 'strikeout_looking', 'groundout', 'flyout', 'lineout', 'popout',
     'sac_fly', 'sac_bunt', 'reached_on_error', 'double_play', 'fielders_choice']) as x
    where x not in (select pa.result from public.plate_appearances pa
                      join public.games g on g.id = pa.game_id
                     where g.league_id = pg_temp.league('Springfield Majors') and g.status = 'final'
                       and pa.result is not null)),
  null, 'majors: hits of every kind, walks, strikeouts, sac flies and bunts, errors and double plays');
select is(
  (select array_agg(x order by x) from unnest(array[
     'stolen_base', 'caught_stealing', 'wild_pitch', 'passed_ball']) as x
    where x not in (select p.play_type from public.plays p
                      join public.games g on g.id = p.game_id
                     where g.league_id = pg_temp.league('Springfield Majors') and g.status = 'final')),
  null, 'majors: steals, caught stealing, wild pitches and passed balls');
select ok(
  (select count(*) from public.fielding_credits f
     join public.plays p on p.id = f.play_id
     join public.games g on g.id = p.game_id
    where g.league_id = pg_temp.league('Springfield Majors') and f.credit_type = 'error') >= 5,
  'majors: errors carry fielding credits');
select ok(
  (select count(*) from public.fielding_credits f
     join public.plays p on p.id = f.play_id
     join public.games g on g.id = p.game_id
    where g.league_id = pg_temp.league('Springfield Majors') and f.credit_type = 'assist') >= 50,
  'majors: outs carry putouts and assists');
select ok(
  (select count(*) from public.substitutions s
     join public.games g on g.id = s.game_id
    where g.league_id = pg_temp.league('Springfield Majors') and s.sub_type = 'pitching_change') >= 20,
  'majors: pitching changes');
select ok(
  exists (select 1 from public.substitutions s
            join public.games g on g.id = s.game_id
           where g.league_id = pg_temp.league('Springfield Majors') and s.sub_type = 'pinch_hit'),
  'majors: a pinch hitter');
select ok(
  (select count(*) from public.hit_locations h
     join public.plays p on p.id = h.play_id
     join public.games g on g.id = p.game_id
    where g.league_id = pg_temp.league('Springfield Majors')) >= 300,
  'majors: balls in play have hit locations (spray charts)');
select is(
  (select count(*)::int from public.game_events e
     join public.games g on g.id = e.game_id
    where e.created_by is null),
  0, 'every scoring event was written as a seed login (request.jwt.claims)');

-- ------------------------------------------------------------
-- Springfield Majors: the forfeit and the two live games
-- ------------------------------------------------------------
select is((select count(*)::int from pg_temp.games('Springfield Majors', 'forfeited')), 1,
  'majors: the forfeit is kept');
select is((select count(*)::int from pg_temp.games('Springfield Majors', 'in_progress')), 2,
  'majors: two games in progress');
select ok(
  exists (select 1 from pg_temp.games('Springfield Majors', 'in_progress') g
           where (public.get_game_state(g.id) ->> 'inning')::int = 1),
  'majors: the live game in the 1st is kept');
select ok(
  exists (select 1 from pg_temp.games('Springfield Majors', 'in_progress') g
            cross join lateral (select public.get_game_state(g.id) as s) x
           where (x.s ->> 'inning')::int = 6
             and x.s ->> 'half' = 'bottom'
             and (x.s ->> 'outs')::int = 2
             and (x.s #>> '{score,home}')::int = (x.s #>> '{score,away}')::int - 1
             and x.s #>> '{runners,second}' is not null),
  'majors: the nearly finished game: bottom of the 6th, home down 1, 2 out, the tying run on second');

-- ------------------------------------------------------------
-- The pitcher board today (v_pitcher_eligibility)
-- ------------------------------------------------------------
select ok(
  exists (select 1 from public.v_pitcher_eligibility e
           where e.league_id = pg_temp.league('Springfield Majors')
             and not e.available_today and e.last_pitched_on < e.today),
  'board: a pitcher still resting from an earlier game');
select ok(
  exists (select 1 from public.v_pitcher_eligibility e
           where e.league_id = pg_temp.league('Springfield Majors')
             and e.available_today and e.last_pitched_on is not null),
  'board: a pitcher who has pitched and is available again');
select ok(
  (select count(distinct e.team_id) from public.v_pitcher_eligibility e
    where e.league_id = pg_temp.league('Springfield Majors') and not e.available_today) >= 4,
  'board: resting pitchers on most teams');

-- ------------------------------------------------------------
-- Springfield Minors and Shelbyville
-- ------------------------------------------------------------
select is((select count(*)::int from public.teams t where t.league_id = pg_temp.league('Springfield Minors')), 2,
  'minors: two teams');
select ok((select count(*) from pg_temp.games('Springfield Minors', 'final')) between 2 and 3,
  'minors: 2 or 3 finals');
select ok((select count(*) from pg_temp.games('Springfield Minors', 'scheduled')) >= 2,
  'minors: a few scheduled games');
select is((select count(*)::int from public.teams t where t.league_id = pg_temp.league('Shelbyville Majors')), 2,
  'shelbyville: two teams');
select ok((select count(*) from pg_temp.games('Shelbyville Majors', 'final')) between 2 and 3,
  'shelbyville: 2 or 3 finals');
select is(
  (select count(*)::int from public.games g
     cross join lateral pg_temp.score(g.id) s
    where g.status = 'final' and s.home = s.away),
  0, 'no final in any league is tied');

select * from finish();
rollback;
