-- ============================================================
-- Simple leagues (v2), final review fixes
-- (20261104000800_final_review_fixes.sql).
--
-- Users (48000000-0000-0000-0000-0000000000NN): 01 owner, 02 scorer, 03 joiner.
-- League L (48a...01). Teams (48d...0N): 1 R rostered (P1-P4, 48c...0N),
-- 2 N name_only, 3 M name_only (no games), 4 K name_only (scheduled game).
-- P9 is a league player on no roster; a1 is a light player of team 2 with a
-- roster entry; a2 a light player without one.
-- Games (48e...0N): 1 R home, N away (the trigger checks); 2 R home, N away
-- (start_game with a smuggled player); 3 K home, R away (scheduled).
-- ============================================================
begin;
select plan(15);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('48000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('frf-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 3) as n;

insert into public.leagues (id, name, timezone) values
  ('48a00000-0000-0000-0000-000000000001', 'Final Review Fixes', 'UTC');
insert into public.seasons (id, league_id, name, is_current) values
  ('48b00000-0000-0000-0000-000000000001', '48a00000-0000-0000-0000-000000000001', 'S', true);
insert into public.league_memberships (league_id, user_id, role) values
  ('48a00000-0000-0000-0000-000000000001', '48000000-0000-0000-0000-000000000001', 'owner'),
  ('48a00000-0000-0000-0000-000000000001', '48000000-0000-0000-0000-000000000002', 'scorer')
on conflict (league_id, user_id) do update set role = excluded.role;
insert into public.teams (id, league_id, name, kind) values
  ('48d00000-0000-0000-0000-000000000001', '48a00000-0000-0000-0000-000000000001', 'R', 'rostered'),
  ('48d00000-0000-0000-0000-000000000002', '48a00000-0000-0000-0000-000000000001', 'N', 'name_only'),
  ('48d00000-0000-0000-0000-000000000003', '48a00000-0000-0000-0000-000000000001', 'M', 'name_only'),
  ('48d00000-0000-0000-0000-000000000004', '48a00000-0000-0000-0000-000000000001', 'K', 'name_only');
insert into public.players (id, league_id, first_name, last_name)
select format('48c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '48a00000-0000-0000-0000-000000000001', 'P', n::text
from generate_series(1, 9) as n;
insert into public.roster_entries (team_id, season_id, player_id)
select '48d00000-0000-0000-0000-000000000001', '48b00000-0000-0000-0000-000000000001',
       format('48c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
from generate_series(1, 4) as n;
insert into public.players (id, league_id, first_name, last_name, light) values
  ('48c00000-0000-0000-0000-0000000000a1', '48a00000-0000-0000-0000-000000000001', 'Lefty', 'X', true),
  ('48c00000-0000-0000-0000-0000000000a2', '48a00000-0000-0000-0000-000000000001', 'Righty', 'Y', true);
insert into public.roster_entries (team_id, season_id, player_id) values
  ('48d00000-0000-0000-0000-000000000002', '48b00000-0000-0000-0000-000000000001',
   '48c00000-0000-0000-0000-0000000000a1');

create function pg_temp.p(n int) returns uuid language sql immutable as $$
  select format('48c00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.g(n int) returns uuid language sql immutable as $$
  select format('48e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.t(n int) returns uuid language sql immutable as $$
  select format('48d00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid $$;
-- A team's placeholder for a slot (made if missing; call as postgres).
create function pg_temp.ph(p_team int, p_slot int) returns uuid language sql security definer as $$
  select private.placeholder_player(pg_temp.t(p_team), p_slot) $$;

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, scheduled_at)
select pg_temp.g(x.n), '48a00000-0000-0000-0000-000000000001', '48b00000-0000-0000-0000-000000000001',
       pg_temp.t(x.h), pg_temp.t(x.a), (x.d::date + time '12:00') at time zone 'UTC'
from (values (1, 1, 2, '2026-06-10'), (2, 1, 2, '2026-06-11'), (3, 4, 1, '2026-06-12')) as x(n, h, a, d);

-- Nine-position rule (D-122): start_game needs each of P C 1B 2B 3B SS LF CF RF in a rostered
-- side's lineup. pg_temp.topup() gives every scheduled game's lineup that has a P (a lineup with
-- none stays short, for the "no pitcher" checks) filler players, rostered on the team for the
-- game's season, at the positions it leaves open. They bat after the lineup's own players.
create function pg_temp.topup() returns void language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  r         record;
  v_missing text[];
  v_pid     uuid;
  i         int;
begin
  for r in
    select s.game_id, s.team_id, g.league_id, g.season_id, max(s.batting_order) as mo,
           array_agg(s.fielding_position) as pos
      from public.lineup_slots s join public.games g on g.id = s.game_id
     where s.fielding_position is not null and g.status = 'scheduled'
     group by s.game_id, s.team_id, g.league_id, g.season_id
    having bool_or(s.fielding_position = 'P')
  loop
    v_missing := private.missing_fielding_positions(r.pos);
    for i in 1 .. cardinality(v_missing) loop
      select p.id into v_pid from public.players p
       where p.league_id = r.league_id and p.first_name = 'Filler' and p.last_name = r.team_id::text || '/' || i;
      if v_pid is null then
        insert into public.players (league_id, first_name, last_name)
        values (r.league_id, 'Filler', r.team_id::text || '/' || i) returning id into v_pid;
      end if;
      if not exists (select 1 from public.roster_entries re
                      where re.team_id = r.team_id and re.season_id = r.season_id and re.player_id = v_pid) then
        insert into public.roster_entries (team_id, season_id, player_id) values (r.team_id, r.season_id, v_pid);
      end if;
      insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
      values (r.game_id, r.team_id, r.mo + i, v_pid, v_missing[i]);
    end loop;
  end loop;
end;
$$;

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select pg_temp.g(2), pg_temp.t(1), x.o, pg_temp.p(x.o), x.pos
from (values (1, 'P'), (2, 'C'), (3, '1B'), (4, 'SS')) as x(o, pos);
select pg_temp.topup();
-- The smuggled player: a league player on no roster, in N's lineup (service role).
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
values (pg_temp.g(2), pg_temp.t(2), 1, pg_temp.p(9), null);
select pg_temp.topup();
-- Placeholders the checks below need, made up front.
select pg_temp.ph(2, 1), pg_temp.ph(3, 1);

select has_trigger('public', 'lineup_slots', 'lineup_slots_name_only_guard',
  'lineup_slots has the name-only guard trigger');

-- ============================================================
-- I-1: a name-only side's slots hold its own players only
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"48000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values (pg_temp.g(1), pg_temp.t(2), 1, pg_temp.p(1), null)$$,
  '22023', null, 'SLOT: a scorer cannot put a rostered player in a name-only slot');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values (pg_temp.g(1), pg_temp.t(2), 1, (select id from public.players
                            where placeholder_team_id = pg_temp.t(3) and placeholder_slot = 1), null)$$,
  '22023', null, 'SLOT: another team''s placeholder is refused');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values (pg_temp.g(1), pg_temp.t(2), 1, '48c00000-0000-0000-0000-0000000000a2', null)$$,
  '22023', null, 'SLOT: a light player with no roster entry on the team is refused');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values (pg_temp.g(1), pg_temp.t(2), 1, (select id from public.players
                           where placeholder_team_id = pg_temp.t(2) and placeholder_slot = 1), null)$$,
  'SLOT: the team''s own placeholder is admitted');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values (pg_temp.g(1), pg_temp.t(2), 2, '48c00000-0000-0000-0000-0000000000a1', null)$$,
  'SLOT: the team''s light player with a roster entry is admitted');
select throws_ok($$update public.lineup_slots set player_id = pg_temp.p(1)
                   where game_id = pg_temp.g(1) and team_id = pg_temp.t(2) and batting_order = 1$$,
  '22023', null, 'SLOT: an update to a rostered player is refused too');

-- start_game refuses a smuggled player (inserted by the service role).
select throws_ok($$select public.start_game(pg_temp.g(2))$$,
  '55000', null, 'START: a name-only side holding a smuggled player cannot start');
reset role;
update public.lineup_slots set player_id = pg_temp.ph(2, 1)
 where game_id = pg_temp.g(2) and team_id = pg_temp.t(2) and batting_order = 1;
set local role authenticated;
set local request.jwt.claims = '{"sub":"48000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.start_game(pg_temp.g(2))$$,
  'START: with the placeholder back, the game starts');
reset role;

-- ============================================================
-- I-2: no kind change while the team has a live game
-- ============================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"48000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$update public.teams set kind = 'rostered' where id = pg_temp.t(4)$$,
  '55000', null, 'KIND: a name-only team with a scheduled game cannot become rostered');
select lives_ok($$update public.teams set kind = 'rostered' where id = pg_temp.t(3)$$,
  'KIND: a name-only team with no games can still become rostered');

-- ============================================================
-- M-5: a placeholder's name is pinned
-- ============================================================
select throws_ok($$update public.players set first_name = 'Hacked'
                   where placeholder_team_id = pg_temp.t(2) and placeholder_slot = 1$$,
  '42501', null, 'PIN: a placeholder''s first name cannot change');
select throws_ok($$update public.players set last_name = 'Hacked'
                   where placeholder_team_id = pg_temp.t(2) and placeholder_slot = 1$$,
  '42501', null, 'PIN: a placeholder''s last name cannot change');
select lives_ok($$update public.players set last_name = 'Z' where id = '48c00000-0000-0000-0000-0000000000a1'$$,
  'PIN: a light player''s name still edits');
reset role;

-- ============================================================
-- M-1: an invite with no creator cannot be redeemed
-- ============================================================
insert into public.invites (code, league_id, role, created_by)
values ('NULLCRTR', '48a00000-0000-0000-0000-000000000001', 'owner', null);
set local role authenticated;
set local request.jwt.claims = '{"sub":"48000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok($$select public.redeem_invite('NULLCRTR')$$,
  '22023', null, 'INVITE: a code with no creator cannot be redeemed');
reset role;

select * from finish();
rollback;
