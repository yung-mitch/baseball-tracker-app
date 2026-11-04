-- ============================================================
-- Simple leagues (v2), app Task 9 fix (20261104000700_scorer_team_ignored.sql):
-- scorer_team_id is nullable and follows the teams.
-- League L (47a...01). Teams A, B, C, D. Game G is inserted with no scorer.
-- ============================================================
begin;
select plan(7);

insert into public.leagues (id, name, timezone) values
  ('47a00000-0000-0000-0000-000000000001', 'Scorer Ignored', 'UTC');
insert into public.seasons (id, league_id, name, is_current) values
  ('47b00000-0000-0000-0000-000000000001', '47a00000-0000-0000-0000-000000000001', 'S', true);
insert into public.teams (id, league_id, name) values
  ('47d00000-0000-0000-0000-000000000001', '47a00000-0000-0000-0000-000000000001', 'A'),
  ('47d00000-0000-0000-0000-000000000002', '47a00000-0000-0000-0000-000000000001', 'B'),
  ('47d00000-0000-0000-0000-000000000003', '47a00000-0000-0000-0000-000000000001', 'C'),
  ('47d00000-0000-0000-0000-000000000004', '47a00000-0000-0000-0000-000000000001', 'D');

select lives_ok($$insert into public.games (id, league_id, season_id, home_team_id, away_team_id)
  values ('47e00000-0000-0000-0000-000000000001', '47a00000-0000-0000-0000-000000000001',
          '47b00000-0000-0000-0000-000000000001', '47d00000-0000-0000-0000-000000000001',
          '47d00000-0000-0000-0000-000000000002')$$,
  'a game inserts with no scorer team');
select is((select scorer_team_id from public.games where id = '47e00000-0000-0000-0000-000000000001'),
  '47d00000-0000-0000-0000-000000000001'::uuid, 'the insert fills the home team');

select lives_ok($$update public.games set home_team_id = '47d00000-0000-0000-0000-000000000003',
  away_team_id = '47d00000-0000-0000-0000-000000000004'
  where id = '47e00000-0000-0000-0000-000000000001'$$,
  'both teams can change although the old scorer team is out of the pair');
select is((select scorer_team_id from public.games where id = '47e00000-0000-0000-0000-000000000001'),
  '47d00000-0000-0000-0000-000000000003'::uuid, 'the scorer team follows the new home team');

select lives_ok($$update public.games set away_team_id = '47d00000-0000-0000-0000-000000000002'
  where id = '47e00000-0000-0000-0000-000000000001'$$, 'changing only the away team works');
select is((select scorer_team_id from public.games where id = '47e00000-0000-0000-0000-000000000001'),
  '47d00000-0000-0000-0000-000000000003'::uuid, 'a scorer team still in the pair is left alone');

select lives_ok($$update public.games set scorer_team_id = null
  where id = '47e00000-0000-0000-0000-000000000001'$$, 'the column accepts null');

select * from finish();
rollback;
