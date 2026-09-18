begin;
select plan(8);

select has_table('public', 'games',        'games table exists');
select has_table('public', 'half_innings', 'half_innings table exists');
select has_table('public', 'lineup_slots', 'lineup_slots table exists');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','11111111-1111-1111-1111-111111111111',
        'authenticated','authenticated','scorer@example.com','x', now(), now(), now());

insert into public.teams (id, owner_id, name) values
  ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','Rockets'),
  ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111','Comets');

-- ruleset_snapshot is required: games must freeze the rules they were played under
select throws_ok(
  $$insert into public.games (id, owner_id, home_team_id, away_team_id)
    values ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111',
            '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333')$$,
  '23502',
  null,
  'game without a ruleset_snapshot is rejected'
);

insert into public.games (id, owner_id, home_team_id, away_team_id, status, ruleset_snapshot)
values ('44444444-4444-4444-4444-444444444444','11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222','33333333-3333-3333-3333-333333333333',
        'in_progress', '{"regulation_innings":6}'::jsonb);

-- a team cannot play itself
select throws_ok(
  $$insert into public.games (owner_id, home_team_id, away_team_id, ruleset_snapshot)
    values ('11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222',
            '22222222-2222-2222-2222-222222222222','{}'::jsonb)$$,
  '23514',
  null,
  'a team cannot be both home and away'
);

insert into public.half_innings (id, owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
values ('55555555-5555-5555-5555-555555555555','11111111-1111-1111-1111-111111111111',
        '44444444-4444-4444-4444-444444444444', 1, 'top',
        '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222');

-- the same half-inning cannot be created twice
select throws_ok(
  $$insert into public.half_innings (owner_id, game_id, inning_number, half, batting_team_id, fielding_team_id)
    values ('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444444', 1, 'top',
            '33333333-3333-3333-3333-333333333333','22222222-2222-2222-2222-222222222222')$$,
  '23505',
  null,
  'duplicate half-inning is rejected'
);

-- continuous batting order allows a 10th+ slot
insert into public.players (id, owner_id, first_name, last_name)
values ('66666666-6666-6666-6666-666666666666','11111111-1111-1111-1111-111111111111','Tenth','Batter');

insert into public.lineup_slots (owner_id, game_id, team_id, batting_order, player_id, fielding_position)
values ('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444444',
        '22222222-2222-2222-2222-222222222222', 12, '66666666-6666-6666-6666-666666666666', 'EH');

select is(
  (select batting_order::int from public.lineup_slots where player_id = '66666666-6666-6666-6666-666666666666'),
  12,
  'batting_order above 9 is allowed for continuous batting order'
);

-- lineup_slots is the one deliberate exception to the default-privilege
-- DELETE revoke: a pre-game lineup correction needs a real delete, and
-- nothing cascades from this table. The fixture row belongs to the fixture
-- owner, so RLS permits it too.
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select lives_ok(
  $$delete from public.lineup_slots where player_id = '66666666-6666-6666-6666-666666666666'$$,
  'authenticated can delete lineup_slots - the one deliberate exception'
);
reset role;

select * from finish();
rollback;
