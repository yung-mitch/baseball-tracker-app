-- Scoring performance (20261202000100, D-164): the game-scoped read policies
-- look up one parent row instead of building the set of every game, and show
-- the same rows as before; the indexes the scoring RPCs rely on exist.
-- Reads the seeded users and league, so it needs a fresh `supabase db reset`.
begin;
select plan(7);

select has_index('public', 'game_events', 'game_events_live_inning_end_idx', 'live inning ends are indexed');
select has_index('public', 'plate_appearances', 'plate_appearances_half_inning_id_idx',
  'plate appearances are indexed by half inning');
select has_index('public', 'substitutions', 'substitutions_game_id_team_id_idx',
  'substitutions are indexed by game and team');
select hasnt_function('private', 'member_game_ids', 'no policy can build the set of every game');

-- Rows of each game-scoped table the current role can read.
create function pg_temp.visible_rows() returns jsonb language sql as $$
  select jsonb_build_object(
    'game_events',            (select count(*) from public.game_events),
    'half_innings',           (select count(*) from public.half_innings),
    'lineup_slots',           (select count(*) from public.lineup_slots),
    'plate_appearances',      (select count(*) from public.plate_appearances),
    'pitches',                (select count(*) from public.pitches),
    'plays',                  (select count(*) from public.plays),
    'runner_advances',        (select count(*) from public.runner_advances),
    'fielding_credits',       (select count(*) from public.fielding_credits),
    'hit_locations',          (select count(*) from public.hit_locations),
    'substitutions',          (select count(*) from public.substitutions),
    'pitching_appearances',   (select count(*) from public.pitching_appearances),
    'pitcher_rest_overrides', (select count(*) from public.pitcher_rest_overrides),
    'passed_balls',           (select count(*) from public.passed_balls));
$$;
grant execute on function pg_temp.visible_rows() to authenticated;

create temp table everything as select pg_temp.visible_rows() as rows;
grant select on everything to authenticated;

select cmp_ok((select (rows ->> 'pitches')::int from everything), '>', 0, 'the seed has a scorebook');

-- The seed has one league, so its members read every row and an outsider none.
select set_config('request.jwt.claims', json_build_object('sub',
  (select id from auth.users where email = 'viewer@example.test'), 'role', 'authenticated')::text, true);
set local role authenticated;
select is(pg_temp.visible_rows(), (select rows from everything), 'a league member reads the whole scorebook');
reset role;

select set_config('request.jwt.claims',
  json_build_object('sub', '55000000-0000-0000-0000-000000000001', 'role', 'authenticated')::text, true);
set local role authenticated;
select is((select sum(value::int) from jsonb_each_text(pg_temp.visible_rows())), 0::bigint,
  'a user in no league reads none of it');
reset role;

select * from finish();
rollback;
