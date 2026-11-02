-- ============================================================
-- Phase 1 hardening (20261023000400_phase1_hardening.sql): the findings of the
-- final whole-branch review (.superpowers/sdd/2026-10-23-phase1-league-tenancy/
-- final-review.md), each reproduced here as a persona doing the forbidden
-- thing, next to the closest allowed cells so the fix is shown not to
-- over-reach.
--
--   C1  invites_select: an invite is visible only to its creator and to
--       callers who could issue it now.
--   I1  lineup_slots writes only while the game is 'scheduled'.
--   I2  a scorer who is not league staff may move status only
--       scheduled -> in_progress -> final.
--   I3  remove_league_member also removes the user's team roles in that
--       league, and accepts team-only members.
--   I4  no poaching (a manager may not roster, or reactivate, a player who has
--       an active entry on another team this season); soft-deleting players
--       and teams is league staff only.
--   M1  organization_accounts.plan and .status are super admin only (league_accounts
--       until 20261028000500, G7).
--
-- Personas (13000000-0000-0000-0000-0000000000NN):
--   01 super   profiles.is_super_admin, no memberships
--   02 comm    L1 commissioner, owner of L1's organization (M1)
--   03 ladmin  L1 league_admin
--   04 m1      T1 manager
--   05 ta1     T1 team_admin (T1 scores every game here)
--   06 m2      T2 manager
--   07 ta2     T2 team_admin (opposing team staff)
--   08 tonly   T1 viewer + T2 team_admin (L1) + T3 viewer (L2): team roles only
--   09 tonly2  T2 viewer only
--   10 both    L1 viewer + T1 manager
--   11 nobody  no memberships
--
-- L1 (13a...01): season S1 (current) and S0 (older), teams T1, T2.
-- L2 (13a...02): team T3.
-- Players (13e...NN):
--   01 on T1             02 on T2
--   03 free agent        04 on T2, plus a soft-deleted T1 entry
--   05 on T2, plus an inactive (active = false) T1 entry
--   06 on T2 in S0 only  07 on T2 in S1 but inactive
--   08 on T1
-- Games (13f...NN), all T1 (home, scorer) vs T2 in S1:
--   01 scheduled, 02 in_progress, 03 final  (lineups)
--   04 scheduled, 05 in_progress            (status transitions)
-- ============================================================

begin;
select plan(69);

-- ------------------------------------------------------------
-- Users
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('13000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('hardening-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 11) as n;

update public.profiles set is_super_admin = true
 where id = '13000000-0000-0000-0000-000000000001';

-- ------------------------------------------------------------
-- Fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.leagues (id, name) values
  ('13a00000-0000-0000-0000-000000000001', 'Hardening One'),
  ('13a00000-0000-0000-0000-000000000002', 'Hardening Two');

-- League One's billing row is its organization's (G7); comm owns that organization.
insert into public.organization_memberships (organization_id, user_id, role)
select organization_id, '13000000-0000-0000-0000-000000000002', 'owner'
  from public.leagues where id = '13a00000-0000-0000-0000-000000000001';

insert into public.seasons (id, league_id, name, is_current) values
  ('13c00000-0000-0000-0000-000000000001', '13a00000-0000-0000-0000-000000000001', 'S1', true),
  ('13c00000-0000-0000-0000-000000000002', '13a00000-0000-0000-0000-000000000001', 'S0', false);

insert into public.teams (id, league_id, name) values
  ('13d00000-0000-0000-0000-000000000001', '13a00000-0000-0000-0000-000000000001', 'T1'),
  ('13d00000-0000-0000-0000-000000000002', '13a00000-0000-0000-0000-000000000001', 'T2'),
  ('13d00000-0000-0000-0000-000000000003', '13a00000-0000-0000-0000-000000000002', 'T3');

insert into public.league_memberships (league_id, user_id, role) values
  ('13a00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000002', 'commissioner'),
  ('13a00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000003', 'league_admin'),
  ('13a00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000010', 'viewer');

insert into public.team_memberships (team_id, user_id, role) values
  ('13d00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000004', 'manager'),
  ('13d00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000005', 'team_admin'),
  ('13d00000-0000-0000-0000-000000000002', '13000000-0000-0000-0000-000000000006', 'manager'),
  ('13d00000-0000-0000-0000-000000000002', '13000000-0000-0000-0000-000000000007', 'team_admin'),
  ('13d00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000008', 'viewer'),
  ('13d00000-0000-0000-0000-000000000002', '13000000-0000-0000-0000-000000000008', 'team_admin'),
  ('13d00000-0000-0000-0000-000000000003', '13000000-0000-0000-0000-000000000008', 'viewer'),
  ('13d00000-0000-0000-0000-000000000002', '13000000-0000-0000-0000-000000000009', 'viewer'),
  ('13d00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000010', 'manager');

insert into public.players (id, league_id, first_name, last_name)
select format('13e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '13a00000-0000-0000-0000-000000000001', 'P', 'Number ' || n
from generate_series(1, 8) as n;

insert into public.roster_entries (team_id, season_id, player_id, active, deleted_at) values
  ('13d00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001', '13e00000-0000-0000-0000-000000000001', true,  null),
  ('13d00000-0000-0000-0000-000000000002', '13c00000-0000-0000-0000-000000000001', '13e00000-0000-0000-0000-000000000002', true,  null),
  ('13d00000-0000-0000-0000-000000000002', '13c00000-0000-0000-0000-000000000001', '13e00000-0000-0000-0000-000000000004', true,  null),
  ('13d00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001', '13e00000-0000-0000-0000-000000000004', true,  now()),
  ('13d00000-0000-0000-0000-000000000002', '13c00000-0000-0000-0000-000000000001', '13e00000-0000-0000-0000-000000000005', true,  null),
  ('13d00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001', '13e00000-0000-0000-0000-000000000005', false, null),
  ('13d00000-0000-0000-0000-000000000002', '13c00000-0000-0000-0000-000000000002', '13e00000-0000-0000-0000-000000000006', true,  null),
  ('13d00000-0000-0000-0000-000000000002', '13c00000-0000-0000-0000-000000000001', '13e00000-0000-0000-0000-000000000007', false, null),
  ('13d00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001', '13e00000-0000-0000-0000-000000000008', true,  null);

insert into public.games (id, league_id, season_id, home_team_id, away_team_id, status, ruleset_snapshot)
select format('13f00000-0000-0000-0000-0000000000%s', lpad(g.n::text, 2, '0'))::uuid,
       '13a00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001',
       '13d00000-0000-0000-0000-000000000001', '13d00000-0000-0000-0000-000000000002',
       g.status, '{}'::jsonb
from (values (1, 'scheduled'), (2, 'in_progress'), (3, 'final'),
             (4, 'scheduled'), (5, 'in_progress')) as g(n, status);

insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
select format('13f00000-0000-0000-0000-0000000000%s', lpad(g::text, 2, '0'))::uuid, s.team_id::uuid,
       s.bo, s.player_id::uuid, s.pos
from generate_series(1, 3) as g,
     (values ('13d00000-0000-0000-0000-000000000001', 1, '13e00000-0000-0000-0000-000000000001', 'P'),
             ('13d00000-0000-0000-0000-000000000002', 1, '13e00000-0000-0000-0000-000000000002', 'P'),
             ('13d00000-0000-0000-0000-000000000002', 2, '13e00000-0000-0000-0000-000000000004', 'C'))
       as s(team_id, bo, player_id, pos);

-- Game 04: since 20261026000100 a scheduled game moves to in_progress only
-- after start_game's checks (games_start_guard: a live game_start event and
-- valid lineups). They are written directly here, so the I2 cells' plain
-- status updates still test only games_update_guard's transitions.
insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position) values
  ('13f00000-0000-0000-0000-000000000004', '13d00000-0000-0000-0000-000000000001', 1, '13e00000-0000-0000-0000-000000000001', 'P'),
  ('13f00000-0000-0000-0000-000000000004', '13d00000-0000-0000-0000-000000000002', 1, '13e00000-0000-0000-0000-000000000002', 'P');
insert into public.game_events (game_id, seq, event_type)
values ('13f00000-0000-0000-0000-000000000004', 1, 'game_start');

insert into public.invites (code, league_id, team_id, role, expires_at, created_by) values
  ('CMSN0001', '13a00000-0000-0000-0000-000000000001', null, 'commissioner', now() + interval '1 day',
               '13000000-0000-0000-0000-000000000002'),
  ('LADM0001', '13a00000-0000-0000-0000-000000000001', null, 'league_admin', now() + interval '1 day',
               '13000000-0000-0000-0000-000000000002'),
  ('MGRT0001', '13a00000-0000-0000-0000-000000000001', '13d00000-0000-0000-0000-000000000001', 'manager',
               now() + interval '1 day', '13000000-0000-0000-0000-000000000003'),
  ('TADM0001', '13a00000-0000-0000-0000-000000000001', '13d00000-0000-0000-0000-000000000001', 'team_admin',
               now() + interval '1 day', '13000000-0000-0000-0000-000000000002'),
  -- Minted by ta1, who could never issue it (or could once, and was demoted):
  -- visible to ta1 only through the creator branch.
  ('TAVW0001', '13a00000-0000-0000-0000-000000000001', '13d00000-0000-0000-0000-000000000001', 'viewer',
               now() + interval '1 day', '13000000-0000-0000-0000-000000000005');

-- Run one statement as the caller and return how many rows it touched. An
-- UPDATE or DELETE that RLS hides matches 0 rows rather than raising.
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ------------------------------------------------------------
-- Structure (as postgres). to_regprocedure, so a missing function fails the
-- assertion instead of aborting the file.
-- ------------------------------------------------------------
select ok(
  not has_function_privilege('authenticated', 'private.can_issue_invite(uuid,uuid,uuid,uuid,text)', 'execute'),
  'C1: private.can_issue_invite stays unexecutable by authenticated (no probing other users)');
select ok(
  coalesce(has_function_privilege('authenticated', to_regprocedure('private.caller_can_manage_invite(uuid,uuid,uuid,text)'), 'execute')
           and not has_function_privilege('anon', to_regprocedure('private.caller_can_manage_invite(uuid,uuid,uuid,text)'), 'execute')
           and (select p.prosecdef from pg_proc p where p.oid = to_regprocedure('private.caller_can_manage_invite(uuid,uuid,uuid,text)')),
           false),
  'C1: private.caller_can_manage_invite (caller-scoped, no user argument; D-75) is security definer and executable by authenticated only');
select is(
  (select count(*)::int
     from unnest(array['public.games_update_guard()',
                       'public.roster_entries_no_poach()',
                       'public.players_soft_delete_guard()',
                       'public.teams_soft_delete_guard()',
                       'public.organization_accounts_billing_guard()']) as f(sig)
    where to_regprocedure(f.sig) is not null
      and not has_function_privilege('authenticated', to_regprocedure(f.sig), 'execute')
      and not has_function_privilege('anon', to_regprocedure(f.sig), 'execute')),
  5,
  'the hardening trigger functions exist and no client role can call them directly');

set local role authenticated;

-- ============================================================
-- C1. Invite visibility follows issuing rights.
-- ============================================================
set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.invites where role = 'commissioner'), 0,
  'C1 ladmin: sees no commissioner invite (so cannot read its code and redeem it)');
select is((select array_agg(code order by code) from public.invites),
  array['LADM0001','MGRT0001','TADM0001','TAVW0001'],
  'C1 ladmin: sees every invite a league_admin could issue');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.invites where role = 'manager'), 0,
  'C1 m1: a manager sees no manager invite for their own team');
select is((select array_agg(code order by code) from public.invites),
  array['TADM0001','TAVW0001'],
  'C1 m1: sees the team_admin and viewer invites for their team');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select array_agg(code order by code) from public.invites), array['TAVW0001'],
  'C1 ta1: sees the invite they created, and nothing else');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is((select count(*)::int from public.invites), 0,
  'C1 m2: sees no T1 invites');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.invites where league_id = '13a00000-0000-0000-0000-000000000001'), 5,
  'C1 comm: sees every invite in the league');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.invites where league_id = '13a00000-0000-0000-0000-000000000001'), 5,
  'C1 super: sees every invite in the league');

-- ============================================================
-- I1. lineup_slots are writable only while the game is scheduled.
-- ============================================================
set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '13f00000-0000-0000-0000-000000000002'
                             and team_id = '13d00000-0000-0000-0000-000000000002' and batting_order = 1$$), 0,
  'I1 ta2: cannot delete its own lineup slot once the game is in progress');
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '13f00000-0000-0000-0000-000000000003'
                             and team_id = '13d00000-0000-0000-0000-000000000002' and batting_order = 1$$), 0,
  'I1 ta2: cannot delete its own lineup slot once the game is final');
select is(pg_temp.n_rows($$update public.lineup_slots set fielding_position = '1B'
                            where game_id = '13f00000-0000-0000-0000-000000000002'
                              and team_id = '13d00000-0000-0000-0000-000000000002' and batting_order = 2$$), 0,
  'I1 ta2: cannot update its own lineup slot once the game is in progress');
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('13f00000-0000-0000-0000-000000000002', '13d00000-0000-0000-0000-000000000002', 3,
                           '13e00000-0000-0000-0000-000000000007', 'LF')$$,
  '42501', null, 'I1 ta2: cannot add to its own lineup once the game is in progress');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('13f00000-0000-0000-0000-000000000001', '13d00000-0000-0000-0000-000000000002', 3,
                          '13e00000-0000-0000-0000-000000000007', 'LF')$$,
  'I1 ta2: adds to its own lineup while the game is scheduled');
select is(pg_temp.n_rows($$update public.lineup_slots set fielding_position = 'RF'
                            where game_id = '13f00000-0000-0000-0000-000000000001'
                              and team_id = '13d00000-0000-0000-0000-000000000002' and batting_order = 3$$), 1,
  'I1 ta2: updates its own lineup while the game is scheduled');
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '13f00000-0000-0000-0000-000000000001'
                             and team_id = '13d00000-0000-0000-0000-000000000002' and batting_order = 3$$), 1,
  'I1 ta2: deletes from its own lineup while the game is scheduled');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('13f00000-0000-0000-0000-000000000002', '13d00000-0000-0000-0000-000000000001', 2,
                           '13e00000-0000-0000-0000-000000000008', 'C')$$,
  '42501', null, 'I1 ta1 (scorer): cannot add to a lineup once the game is in progress');
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '13f00000-0000-0000-0000-000000000003'
                             and team_id = '13d00000-0000-0000-0000-000000000001' and batting_order = 1$$), 0,
  'I1 ta1 (scorer): cannot delete a lineup slot of a final game');
select throws_ok($$update public.lineup_slots set game_id = '13f00000-0000-0000-0000-000000000002', batting_order = 9
                    where game_id = '13f00000-0000-0000-0000-000000000001'
                      and team_id = '13d00000-0000-0000-0000-000000000001' and batting_order = 1$$,
  '42501', null, 'I1 ta1 (scorer): cannot move a scheduled game''s slot into an in-progress game (WITH CHECK)');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('13f00000-0000-0000-0000-000000000002', '13d00000-0000-0000-0000-000000000001', 3,
                           '13e00000-0000-0000-0000-000000000008', 'EH')$$,
  '42501', null, 'I1 comm: league staff cannot add to a lineup once the game is in progress either');
select is(pg_temp.n_rows($$delete from public.lineup_slots where game_id = '13f00000-0000-0000-0000-000000000003'
                             and team_id = '13d00000-0000-0000-0000-000000000002' and batting_order = 2$$), 0,
  'I1 comm: cannot delete a lineup slot of a final game');
select lives_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                  values ('13f00000-0000-0000-0000-000000000001', '13d00000-0000-0000-0000-000000000001', 3,
                          '13e00000-0000-0000-0000-000000000008', 'EH')$$,
  'I1 comm: adds to a lineup while the game is scheduled');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$insert into public.lineup_slots (game_id, team_id, batting_order, player_id, fielding_position)
                   values ('13f00000-0000-0000-0000-000000000003', '13d00000-0000-0000-0000-000000000001', 3,
                           '13e00000-0000-0000-0000-000000000008', 'EH')$$,
  '42501', null, 'I1 super: not exempt, cannot add to a final game''s lineup');

-- ============================================================
-- I2. A non-league-staff scorer moves status only forward along
--     scheduled -> in_progress -> final.
-- ============================================================
set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$update public.games set status = 'forfeited' where id = '13f00000-0000-0000-0000-000000000004'$$,
  '42501', null, 'I2 ta1: cannot forfeit a scheduled game');
select throws_ok($$update public.games set status = 'final' where id = '13f00000-0000-0000-0000-000000000004'$$,
  '42501', null, 'I2 ta1: cannot jump a scheduled game straight to final');
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '13f00000-0000-0000-0000-000000000004'$$), 1,
  'I2 ta1: scheduled -> in_progress is allowed');
select is(pg_temp.n_rows($$update public.games set status = 'final' where id = '13f00000-0000-0000-0000-000000000004'$$), 1,
  'I2 ta1: in_progress -> final is allowed');
select throws_ok($$update public.games set status = 'in_progress' where id = '13f00000-0000-0000-0000-000000000004'$$,
  '42501', null, 'I2 ta1: cannot reopen a final game');
select throws_ok($$update public.games set status = 'scheduled' where id = '13f00000-0000-0000-0000-000000000004'$$,
  '42501', null, 'I2 ta1: cannot move a final game back to scheduled');
select throws_ok($$update public.games set status = 'suspended' where id = '13f00000-0000-0000-0000-000000000005'$$,
  '42501', null, 'I2 ta1: cannot suspend an in-progress game');
select throws_ok($$update public.games set status = 'scheduled' where id = '13f00000-0000-0000-0000-000000000005'$$,
  '42501', null, 'I2 ta1: cannot move an in-progress game back to scheduled');
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '13f00000-0000-0000-0000-000000000005'$$), 1,
  'I2 ta1: an UPDATE that leaves status unchanged is still allowed (the scoring RPCs'' row lock path)');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000002","role":"authenticated"}';
-- Since Phase 3 (20261025000200) league staff follow a fixed transition table
-- too: reopening a final game is final -> in_progress (final -> scheduled is
-- refused; see 16_phase3_league_ops_test.sql).
select is(pg_temp.n_rows($$update public.games set status = 'in_progress' where id = '13f00000-0000-0000-0000-000000000004'$$), 1,
  'I2 comm: league staff may reopen a final game');
select is(pg_temp.n_rows($$update public.games set status = 'suspended' where id = '13f00000-0000-0000-0000-000000000005'$$), 1,
  'I2 comm: league staff may suspend an in-progress game');

-- ============================================================
-- I4. Rosters and soft delete.
-- ============================================================
set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                   values ('13d00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001',
                           '13e00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'I4 m1: cannot roster a player who is active on T2 this season (poaching)');
select is(pg_temp.n_rows($$update public.players set last_name = 'Poached' where id = '13e00000-0000-0000-0000-000000000002'$$), 0,
  'I4 m1: so can_edit_player gives m1 no edit rights over T2''s player');
select throws_ok($$update public.roster_entries set deleted_at = null
                    where team_id = '13d00000-0000-0000-0000-000000000001'
                      and player_id = '13e00000-0000-0000-0000-000000000004'$$,
  '42501', null, 'I4 m1: cannot un-delete an old T1 entry for a player now active on T2');
select throws_ok($$update public.roster_entries set active = true
                    where team_id = '13d00000-0000-0000-0000-000000000001'
                      and player_id = '13e00000-0000-0000-0000-000000000005'$$,
  '42501', null, 'I4 m1: cannot re-activate an inactive T1 entry for a player now active on T2');
select is(pg_temp.n_rows($$update public.players set last_name = 'Poached' where id = '13e00000-0000-0000-0000-000000000005'$$), 0,
  'I4 m1: and still has no edit rights over that player (its T1 entry is inactive)');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('13d00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001',
                          '13e00000-0000-0000-0000-000000000003')$$,
  'I4 m1: rosters a free agent');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('13d00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001',
                          '13e00000-0000-0000-0000-000000000006')$$,
  'I4 m1: rosters a player who was on T2 only in another season');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('13d00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001',
                          '13e00000-0000-0000-0000-000000000007')$$,
  'I4 m1: rosters a player whose T2 entry this season is inactive');
select is(pg_temp.n_rows($$update public.roster_entries set jersey_number = '7'
                            where team_id = '13d00000-0000-0000-0000-000000000001'
                              and player_id = '13e00000-0000-0000-0000-000000000001'$$), 1,
  'I4 m1: edits an existing T1 roster entry');
select is(pg_temp.n_rows($$update public.roster_entries set deleted_at = now()
                            where team_id = '13d00000-0000-0000-0000-000000000001'
                              and player_id = '13e00000-0000-0000-0000-000000000003'$$), 1,
  'I4 m1: removes (soft-deletes) a T1 roster entry');
select throws_ok($$update public.teams set deleted_at = now() where id = '13d00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'I4 m1: cannot soft-delete their own team');
select throws_ok($$update public.players set deleted_at = now() where id = '13e00000-0000-0000-0000-000000000001'$$,
  '42501', null, 'I4 m1: cannot soft-delete a player on their roster');
select is(pg_temp.n_rows($$update public.teams set primary_color = '#131313' where id = '13d00000-0000-0000-0000-000000000001'$$), 1,
  'I4 m1: still edits their own team''s details');
select is(pg_temp.n_rows($$update public.players set first_name = 'Edited' where id = '13e00000-0000-0000-0000-000000000001'$$), 1,
  'I4 m1: still edits a player on their roster');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.teams set deleted_at = now() where id = '13d00000-0000-0000-0000-000000000002'$$)
        + pg_temp.n_rows($$update public.teams set deleted_at = null  where id = '13d00000-0000-0000-0000-000000000002'$$), 2,
  'I4 ladmin: league staff soft-delete and restore a team');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.players set deleted_at = now() where id = '13e00000-0000-0000-0000-000000000008'$$)
        + pg_temp.n_rows($$update public.players set deleted_at = null  where id = '13e00000-0000-0000-0000-000000000008'$$), 2,
  'I4 comm: league staff soft-delete and restore a player');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('13d00000-0000-0000-0000-000000000001', '13c00000-0000-0000-0000-000000000001',
                          '13e00000-0000-0000-0000-000000000002')$$,
  'I4 comm: league staff may put a player on a second team (transfers)');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.roster_entries set jersey_number = '22'
                            where team_id = '13d00000-0000-0000-0000-000000000001'
                              and player_id = '13e00000-0000-0000-0000-000000000002'$$), 1,
  'I4 m1: may edit the staff-made T1 entry for a player also on T2 (not a reactivation)');

-- ============================================================
-- M1. Billing plan and status are super admin only.
-- ============================================================
set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$update public.organization_accounts set plan = 'premium' where organization_id = (select organization_id from public.leagues where id = '13a00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'M1 comm: cannot upgrade the plan');
select throws_ok($$update public.organization_accounts set status = 'cancelled' where organization_id = (select organization_id from public.leagues where id = '13a00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'M1 comm: cannot change the account status');
select is(pg_temp.n_rows($$update public.organization_accounts
                              set billing_contact_name = 'Pat', billing_email = 'pat@example.com', notes = 'n'
                            where organization_id = (select organization_id from public.leagues where id = '13a00000-0000-0000-0000-000000000001')$$), 1,
  'M1 comm: updates billing contact, billing email and notes');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.organization_accounts set plan = 'standard', status = 'past_due'
                            where organization_id = (select organization_id from public.leagues where id = '13a00000-0000-0000-0000-000000000001')$$), 1,
  'M1 super: changes plan and status');

reset role;
select is((select array[plan, status, billing_email] from public.organization_accounts
            where organization_id = (select organization_id from public.leagues where id = '13a00000-0000-0000-0000-000000000001')),
  array['standard', 'past_due', 'pat@example.com'],
  'M1: the account holds the super admin''s plan/status and the owner''s billing email');
set local role authenticated;

-- ============================================================
-- I3. remove_league_member covers team roles in the league.
-- ============================================================
set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000008","role":"authenticated"}';
select lives_ok($$select public.remove_league_member('13a00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000008')$$,
  'I3 tonly: a member with only team roles may leave the league');
select is((select count(*)::int from public.teams where league_id = '13a00000-0000-0000-0000-000000000001'), 0,
  'I3 tonly: after leaving, the league''s teams are no longer readable');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok($$select public.remove_league_member('13a00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000009')$$,
  '42501', null, 'I3 m2: a manager (not league staff) may not remove a team-only member from the league');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select public.remove_league_member('13a00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000009')$$,
  'I3 ladmin: league staff remove a member who has only a team role');

set local request.jwt.claims = '{"sub":"13000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select public.remove_league_member('13a00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000010')$$,
  'I3 comm: removes a member who is a league viewer and a T1 manager');
select throws_ok($$select public.remove_league_member('13a00000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000011')$$,
  'P0002', null, 'I3 comm: removing someone with no role at all in the league is still P0002');

reset role;
select is((select count(*)::int from public.team_memberships m
             join public.teams t on t.id = m.team_id
            where t.league_id = '13a00000-0000-0000-0000-000000000001'
              and m.user_id in ('13000000-0000-0000-0000-000000000008',
                                '13000000-0000-0000-0000-000000000009',
                                '13000000-0000-0000-0000-000000000010')), 0,
  'I3: the removed users hold no team role on any team in the league');
select is((select count(*)::int from public.league_memberships
            where league_id = '13a00000-0000-0000-0000-000000000001'
              and user_id = '13000000-0000-0000-0000-000000000010'), 0,
  'I3: and the league role is gone too');
select is((select role from public.team_memberships
            where team_id = '13d00000-0000-0000-0000-000000000003'
              and user_id = '13000000-0000-0000-0000-000000000008'), 'viewer',
  'I3: team roles in another league are untouched');
select is((select count(*)::int from public.team_memberships
            where team_id = '13d00000-0000-0000-0000-000000000001'
              and user_id in ('13000000-0000-0000-0000-000000000004', '13000000-0000-0000-0000-000000000005')), 2,
  'I3: other members'' team roles are untouched');

select * from finish();
rollback;
