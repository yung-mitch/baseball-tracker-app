-- ============================================================
-- Phase 2 DB (20261024000100_phase2_db.sql):
--
--   I4r  the residual of Phase 1 finding I4: a manager could insert an
--        INACTIVE roster entry for another team's active player and then edit
--        that player through private.can_edit_player. can_edit_player now
--        needs an active entry, and roster_entries_no_poach checks inactive
--        inserts and updates too.
--   LM   public.league_members(p_league): the member directory.
--   INV  public.v_invites: the invite list, read through invites RLS.
--   PRF  public.update_my_profile(p_display_name): validated rename.
--
-- Personas (14000000-0000-0000-0000-0000000000NN), display names in quotes:
--   01 super    'Zed Super'   profiles.is_super_admin, no memberships
--   02 comm     'Alice Comm'  L1 commissioner
--   03 ladmin   'Bob Admin'   L1 league_admin
--   04 lview    'Cara View'   L1 viewer
--   05 m1       'Dan Mgr'     T1 manager
--   06 tv1      'Eve Fan'     T1 viewer + T3 manager (L2): team roles only in L1
--   07 both     'Finn Both'   L1 viewer + T1 team_admin + T2 viewer
--   08 m2       'Gus Mgr2'    T2 manager
--   09 other    'Hal Other'   L2 commissioner only
--   10 nobody   'Ivy Nobody'  no memberships
--   11 ghost    'Kim Ghost'   viewer of the soft-deleted team T4 (L1) only
--
-- L1 (14a...01): seasons S1 (current) and S0 (past); teams T1 Tigers, T2 Bears, T4 Old Sox
--                (soft-deleted).
-- L2 (14a...02): team T3 Hawks.
-- Players (14e...NN), all L1:
--   01 on T1             02 on T2
--   03 free agent        04 on T2, plus a soft-deleted INACTIVE T1 entry
--   05 on T2, plus a staff-made inactive T1 entry
--   06 on T2             07 free agent
--   08 on T2 in S1, plus a staff-made active T1 entry in S0
--   09 on T1 in S0 only (last season's player, now unrostered)
-- ============================================================

begin;
select plan(82);

-- ------------------------------------------------------------
-- Users
-- ------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('14000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('phase2-%s@example.com', n), 'x', now(), now(), now()
from generate_series(1, 11) as n;

update public.profiles p set display_name = d.name
  from (values (1, 'Zed Super'), (2, 'Alice Comm'), (3, 'Bob Admin'), (4, 'Cara View'),
               (5, 'Dan Mgr'), (6, 'Eve Fan'), (7, 'Finn Both'), (8, 'Gus Mgr2'),
               (9, 'Hal Other'), (10, 'Ivy Nobody'), (11, 'Kim Ghost')) as d(n, name)
 where p.id = format('14000000-0000-0000-0000-0000000000%s', lpad(d.n::text, 2, '0'))::uuid;

update public.profiles set is_super_admin = true
 where id = '14000000-0000-0000-0000-000000000001';

-- ------------------------------------------------------------
-- Fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.leagues (id, name) values
  ('14a00000-0000-0000-0000-000000000001', 'Phase Two One'),
  ('14a00000-0000-0000-0000-000000000002', 'Phase Two Two');

insert into public.seasons (id, league_id, name, is_current) values
  ('14c00000-0000-0000-0000-000000000001', '14a00000-0000-0000-0000-000000000001', 'S1', true),
  ('14c00000-0000-0000-0000-000000000002', '14a00000-0000-0000-0000-000000000001', 'S0', false);

insert into public.teams (id, league_id, name, deleted_at) values
  ('14d00000-0000-0000-0000-000000000001', '14a00000-0000-0000-0000-000000000001', 'T1 Tigers',  null),
  ('14d00000-0000-0000-0000-000000000002', '14a00000-0000-0000-0000-000000000001', 'T2 Bears',   null),
  ('14d00000-0000-0000-0000-000000000003', '14a00000-0000-0000-0000-000000000002', 'T3 Hawks',   null),
  ('14d00000-0000-0000-0000-000000000004', '14a00000-0000-0000-0000-000000000001', 'T4 Old Sox', now());

insert into public.league_memberships (league_id, user_id, role) values
  ('14a00000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000002', 'commissioner'),
  ('14a00000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000003', 'league_admin'),
  ('14a00000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000004', 'viewer'),
  ('14a00000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000007', 'viewer'),
  ('14a00000-0000-0000-0000-000000000002', '14000000-0000-0000-0000-000000000009', 'commissioner');

insert into public.team_memberships (team_id, user_id, role) values
  ('14d00000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000005', 'manager'),
  ('14d00000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000006', 'viewer'),
  ('14d00000-0000-0000-0000-000000000003', '14000000-0000-0000-0000-000000000006', 'manager'),
  ('14d00000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000007', 'team_admin'),
  ('14d00000-0000-0000-0000-000000000002', '14000000-0000-0000-0000-000000000007', 'viewer'),
  ('14d00000-0000-0000-0000-000000000002', '14000000-0000-0000-0000-000000000008', 'manager'),
  ('14d00000-0000-0000-0000-000000000004', '14000000-0000-0000-0000-000000000011', 'viewer');

insert into public.players (id, league_id, first_name, last_name)
select format('14e00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       '14a00000-0000-0000-0000-000000000001', 'P', 'Number ' || n
from generate_series(1, 9) as n;

insert into public.roster_entries (team_id, season_id, player_id, active, deleted_at) values
  ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000001', '14e00000-0000-0000-0000-000000000001', true,  null),
  ('14d00000-0000-0000-0000-000000000002', '14c00000-0000-0000-0000-000000000001', '14e00000-0000-0000-0000-000000000002', true,  null),
  ('14d00000-0000-0000-0000-000000000002', '14c00000-0000-0000-0000-000000000001', '14e00000-0000-0000-0000-000000000004', true,  null),
  ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000001', '14e00000-0000-0000-0000-000000000004', false, now()),
  ('14d00000-0000-0000-0000-000000000002', '14c00000-0000-0000-0000-000000000001', '14e00000-0000-0000-0000-000000000005', true,  null),
  ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000001', '14e00000-0000-0000-0000-000000000005', false, null),
  ('14d00000-0000-0000-0000-000000000002', '14c00000-0000-0000-0000-000000000001', '14e00000-0000-0000-0000-000000000006', true,  null),
  ('14d00000-0000-0000-0000-000000000002', '14c00000-0000-0000-0000-000000000001', '14e00000-0000-0000-0000-000000000008', true,  null),
  ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000002', '14e00000-0000-0000-0000-000000000008', true,  null),
  ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000002', '14e00000-0000-0000-0000-000000000009', true,  null);

-- created_at is set explicitly: now() is fixed for the whole transaction, and
-- the view lists newest first.
insert into public.invites (code, league_id, team_id, role, expires_at, created_by, created_at) values
  ('CMSN1401', '14a00000-0000-0000-0000-000000000001', null, 'commissioner', now() + interval '1 day',
               '14000000-0000-0000-0000-000000000002', now() - interval '5 hours'),
  ('LADM1401', '14a00000-0000-0000-0000-000000000001', null, 'league_admin', now() + interval '1 day',
               '14000000-0000-0000-0000-000000000002', now() - interval '4 hours'),
  ('MGRT1401', '14a00000-0000-0000-0000-000000000001', '14d00000-0000-0000-0000-000000000001', 'manager',
               now() + interval '1 day', '14000000-0000-0000-0000-000000000003', now() - interval '3 hours'),
  ('TADM1401', '14a00000-0000-0000-0000-000000000001', '14d00000-0000-0000-0000-000000000001', 'team_admin',
               now() + interval '1 day', '14000000-0000-0000-0000-000000000002', now() - interval '2 hours'),
  ('T2VW1401', '14a00000-0000-0000-0000-000000000001', '14d00000-0000-0000-0000-000000000002', 'viewer',
               now() + interval '1 day', '14000000-0000-0000-0000-000000000008', now() - interval '1 hour'),
  ('L2VW1401', '14a00000-0000-0000-0000-000000000002', null, 'viewer', now() + interval '1 day',
               '14000000-0000-0000-0000-000000000009', now());

-- Run one statement as the caller and return how many rows it touched. An
-- UPDATE that RLS hides matches 0 rows rather than raising.
create function pg_temp.n_rows(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ------------------------------------------------------------
-- Structure (as postgres). to_regprocedure / to_regclass, so a missing
-- object fails the assertion instead of aborting the file.
-- ------------------------------------------------------------
select ok(
  coalesce((select p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
              from pg_proc p where p.oid = to_regprocedure('public.league_members(uuid)')), false)
  and coalesce(has_function_privilege('authenticated', to_regprocedure('public.league_members(uuid)'), 'execute')
               and not has_function_privilege('anon', to_regprocedure('public.league_members(uuid)'), 'execute'), false),
  'LM: league_members is security definer, search_path pinned, executable by authenticated only');
select ok(
  coalesce((select p.proconfig @> array['search_path=public, pg_temp']
              from pg_proc p where p.oid = to_regprocedure('public.update_my_profile(text)')), false)
  and coalesce(has_function_privilege('authenticated', to_regprocedure('public.update_my_profile(text)'), 'execute')
               and not has_function_privilege('anon', to_regprocedure('public.update_my_profile(text)'), 'execute'), false),
  'PRF: update_my_profile has search_path pinned and is executable by authenticated only');
select ok(
  coalesce((select 'security_invoker=true' = any (c.reloptions)
              from pg_class c where c.oid = to_regclass('public.v_invites') and c.relkind = 'v'), false)
  and coalesce(has_table_privilege('authenticated', to_regclass('public.v_invites'), 'select')
               and not has_table_privilege('anon', to_regclass('public.v_invites'), 'select'), false),
  'INV: v_invites is a security_invoker view, readable by authenticated only');
select is(
  (select array_agg(a.attname::text order by a.attnum)
     from pg_attribute a
    where a.attrelid = to_regclass('public.v_invites') and a.attnum > 0 and not a.attisdropped),
  array['id','organization_id','league_id','code','role','team_id','team_name','created_by','created_by_name',
        'expires_at','max_uses','use_count','revoked_at','created_at'],
  'INV: v_invites columns');

select ok(
  coalesce(not has_function_privilege('authenticated', to_regprocedure('public.profiles_display_name_guard()'), 'execute')
           and not has_function_privilege('anon', to_regprocedure('public.profiles_display_name_guard()'), 'execute'), false),
  'PRF: the display-name guard trigger function exists and no client role can call it');

set local role authenticated;

-- ============================================================
-- I4r. Inactive roster entries give no edit rights and cannot be used to
--      poach.
-- ============================================================
set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id, active)
                   values ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000001',
                           '14e00000-0000-0000-0000-000000000002', false)$$,
  '42501', null, 'I4r m1: cannot insert an INACTIVE T1 entry for a player active on T2');
select is(pg_temp.n_rows($$update public.players set last_name = 'Poached' where id = '14e00000-0000-0000-0000-000000000002'$$), 0,
  'I4r m1: insert inactive, then edit: no edit rights over T2''s player');
select is(pg_temp.n_rows($$update public.players set last_name = 'Poached' where id = '14e00000-0000-0000-0000-000000000005'$$), 0,
  'I4r m1: an existing inactive T1 entry gives no edit rights over a player active on T2');
select throws_ok($$update public.roster_entries set deleted_at = null
                    where team_id = '14d00000-0000-0000-0000-000000000001'
                      and player_id = '14e00000-0000-0000-0000-000000000004'$$,
  '42501', null, 'I4r m1: cannot un-delete an old T1 entry as inactive for a player active on T2');
select throws_ok($$update public.roster_entries set active = true
                    where team_id = '14d00000-0000-0000-0000-000000000001'
                      and player_id = '14e00000-0000-0000-0000-000000000005'$$,
  '42501', null, 'I4r m1: still cannot re-activate the inactive T1 entry');
select is(pg_temp.n_rows($$update public.roster_entries set jersey_number = '55'
                            where team_id = '14d00000-0000-0000-0000-000000000001'
                              and player_id = '14e00000-0000-0000-0000-000000000005'$$), 1,
  'I4r m1: edits the existing inactive T1 entry without reactivating it (not re-checked)');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id, active)
                  values ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000001',
                          '14e00000-0000-0000-0000-000000000003', false)$$,
  'I4r m1: inserts an inactive T1 entry for a free agent');
select throws_ok($$update public.roster_entries set player_id = '14e00000-0000-0000-0000-000000000006'
                    where team_id = '14d00000-0000-0000-0000-000000000001'
                      and player_id = '14e00000-0000-0000-0000-000000000003'$$,
  '42501', null, 'I4r m1: cannot re-point an inactive entry at a player active on T2');
select is(pg_temp.n_rows($$update public.players set last_name = 'Benched' where id = '14e00000-0000-0000-0000-000000000003'$$), 0,
  'I4r m1: an inactive entry, even for a free agent, gives no edit rights');
select is(pg_temp.n_rows($$update public.players set last_name = 'Edited' where id = '14e00000-0000-0000-0000-000000000001'$$), 1,
  'I4r m1: still edits a player with an active T1 entry');
select is(pg_temp.n_rows($$update public.roster_entries set active = false
                            where team_id = '14d00000-0000-0000-0000-000000000001'
                              and player_id = '14e00000-0000-0000-0000-000000000001'$$), 1,
  'I4r m1: may deactivate a T1 entry');
select is(pg_temp.n_rows($$update public.roster_entries set active = true
                            where team_id = '14d00000-0000-0000-0000-000000000001'
                              and player_id = '14e00000-0000-0000-0000-000000000001'$$), 1,
  'I4r m1: and re-activate it when the player is on no other team');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000001',
                          '14e00000-0000-0000-0000-000000000007')$$,
  'I4r m1: rosters a free agent as active');

-- Cross-season path: managers are kept to the current season, and only
-- current-season entries give edit rights.
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                   values ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000002',
                           '14e00000-0000-0000-0000-000000000002')$$,
  '42501', null, 'I4r m1: cannot insert an ACTIVE T1 entry into another (past) season for T2''s current player');
select is(pg_temp.n_rows($$update public.players set last_name = 'Poached' where id = '14e00000-0000-0000-0000-000000000002'$$), 0,
  'I4r m1: insert into another season, then edit: no edit rights');
select throws_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                   values ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000002',
                           '14e00000-0000-0000-0000-000000000007')$$,
  '42501', null, 'I4r m1: cannot roster even a free agent outside the current season');
select is(pg_temp.n_rows($$update public.players set last_name = 'Poached' where id = '14e00000-0000-0000-0000-000000000008'$$), 0,
  'I4r m1: a staff-made active T1 entry in a past season gives no edit rights over T2''s current player');
select is(pg_temp.n_rows($$update public.players set last_name = 'Alumni' where id = '14e00000-0000-0000-0000-000000000009'$$), 0,
  'I4r m1: last season''s T1 player is no longer editable by the T1 manager');
select throws_ok($$update public.roster_entries set jersey_number = '9'
                    where team_id = '14d00000-0000-0000-0000-000000000001'
                      and season_id = '14c00000-0000-0000-0000-000000000002'
                      and player_id = '14e00000-0000-0000-0000-000000000009'$$,
  '42501', null, 'I4r m1: cannot edit a past season''s roster entry');
select throws_ok($$update public.roster_entries set deleted_at = now()
                    where team_id = '14d00000-0000-0000-0000-000000000001'
                      and season_id = '14c00000-0000-0000-0000-000000000002'
                      and player_id = '14e00000-0000-0000-0000-000000000009'$$,
  '42501', null, 'I4r m1: cannot soft-delete a past season''s roster entry');
select throws_ok($$update public.roster_entries set season_id = '14c00000-0000-0000-0000-000000000002'
                    where team_id = '14d00000-0000-0000-0000-000000000001'
                      and season_id = '14c00000-0000-0000-0000-000000000001'
                      and player_id = '14e00000-0000-0000-0000-000000000007'$$,
  '42501', null, 'I4r m1: cannot move a current-season entry into a past season');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id, active)
                  values ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000001',
                          '14e00000-0000-0000-0000-000000000006', false)$$,
  'I4r comm: league staff may still add an inactive entry for a player active on another team');
select is(pg_temp.n_rows($$update public.players set last_name = 'Staff' where id = '14e00000-0000-0000-0000-000000000006'$$), 1,
  'I4r comm: league staff edit any player in the league');
select lives_ok($$insert into public.roster_entries (team_id, season_id, player_id)
                  values ('14d00000-0000-0000-0000-000000000001', '14c00000-0000-0000-0000-000000000002',
                          '14e00000-0000-0000-0000-000000000002')$$,
  'I4r comm: league staff may roster into a past season');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(pg_temp.n_rows($$update public.roster_entries set jersey_number = '10'
                            where team_id = '14d00000-0000-0000-0000-000000000001'
                              and season_id = '14c00000-0000-0000-0000-000000000002'
                              and player_id = '14e00000-0000-0000-0000-000000000009'$$), 1,
  'I4r ladmin: league staff may edit a past season''s roster entry');

-- ============================================================
-- LM. league_members
-- ============================================================
set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000010","role":"authenticated"}';
select throws_ok($$select * from public.league_members('14a00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'LM nobody: a non-member may not list the league''s members');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000009","role":"authenticated"}';
select throws_ok($$select * from public.league_members('14a00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'LM other: a member of another league may not list this league''s members');

set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$select * from public.league_members('14a00000-0000-0000-0000-000000000001')$$,
  '42501', null, 'LM: not signed in -> 42501');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok($$select * from public.league_members('14a00000-0000-0000-0000-0000000000ff')$$,
  '42501', null, 'LM comm: an unknown league is indistinguishable from one you are not in (42501)');
select is((select array_agg(display_name) from public.league_members('14a00000-0000-0000-0000-000000000001')),
  array['Alice Comm','Bob Admin','Cara View','Dan Mgr','Eve Fan','Finn Both','Gus Mgr2','Kim Ghost'],
  'LM comm: one row per league or team member, ordered by display_name (super admin and outsiders not listed)');
select is((select array_agg(user_id) from public.league_members('14a00000-0000-0000-0000-000000000001')),
  array['14000000-0000-0000-0000-000000000002','14000000-0000-0000-0000-000000000003',
        '14000000-0000-0000-0000-000000000004','14000000-0000-0000-0000-000000000005',
        '14000000-0000-0000-0000-000000000006','14000000-0000-0000-0000-000000000007',
        '14000000-0000-0000-0000-000000000008','14000000-0000-0000-0000-000000000011']::uuid[],
  'LM comm: user_ids in the same order');
select is((select email from public.league_members('14a00000-0000-0000-0000-000000000001')
            where user_id = '14000000-0000-0000-0000-000000000005'),
  'phase2-5@example.com', 'LM comm: league staff see email (from auth.users)');
select is((select count(email)::int from public.league_members('14a00000-0000-0000-0000-000000000001')), 8,
  'LM comm: every member''s email is returned to the commissioner');
select is((select league_role from public.league_members('14a00000-0000-0000-0000-000000000001')
            where user_id = '14000000-0000-0000-0000-000000000003'),
  'league_admin', 'LM comm: league_role');
select is((select team_roles from public.league_members('14a00000-0000-0000-0000-000000000001')
            where user_id = '14000000-0000-0000-0000-000000000002'),
  '[]'::jsonb, 'LM comm: a league-only member has an empty team_roles array');
select is((select array[league_role, team_roles::text] from public.league_members('14a00000-0000-0000-0000-000000000001')
            where user_id = '14000000-0000-0000-0000-000000000007'),
  array['viewer',
        jsonb_build_array(
          jsonb_build_object('team_id', '14d00000-0000-0000-0000-000000000001', 'team_name', 'T1 Tigers', 'role', 'team_admin'),
          jsonb_build_object('team_id', '14d00000-0000-0000-0000-000000000002', 'team_name', 'T2 Bears',  'role', 'viewer'))::text],
  'LM comm: a member with a league role and two team roles, team roles ordered by team name');
select is((select array[league_role, team_roles::text] from public.league_members('14a00000-0000-0000-0000-000000000001')
            where user_id = '14000000-0000-0000-0000-000000000006'),
  array[null,
        jsonb_build_array(
          jsonb_build_object('team_id', '14d00000-0000-0000-0000-000000000001', 'team_name', 'T1 Tigers', 'role', 'viewer'))::text],
  'LM comm: a team-only member has a null league_role, and their team role in L2 is not listed');
select is((select team_roles from public.league_members('14a00000-0000-0000-0000-000000000001')
            where user_id = '14000000-0000-0000-0000-000000000011'),
  jsonb_build_array(
    jsonb_build_object('team_id', '14d00000-0000-0000-0000-000000000004', 'team_name', 'T4 Old Sox', 'role', 'viewer')),
  'LM comm: a role on a soft-deleted team is still listed (it still grants league access, so staff must see it to remove it)');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(email)::int from public.league_members('14a00000-0000-0000-0000-000000000001')), 8,
  'LM ladmin: league_admin also sees emails');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select array[count(*), count(email)]::int[] from public.league_members('14a00000-0000-0000-0000-000000000001')),
  array[8, 8], 'LM super: a super admin lists the league with emails (and is not listed)');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select array[count(*), count(email)]::int[] from public.league_members('14a00000-0000-0000-0000-000000000001')),
  array[8, 0], 'LM lview: a league viewer lists every member, with no emails');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select array[count(*), count(email)]::int[] from public.league_members('14a00000-0000-0000-0000-000000000001')),
  array[8, 0], 'LM m1: a team manager lists every member, with no emails');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000006","role":"authenticated"}';
select is((select array[count(*), count(email)]::int[] from public.league_members('14a00000-0000-0000-0000-000000000001')),
  array[8, 0], 'LM tv1: a member through a team role only may list the league, with no emails');
select is((select array_agg(display_name) from public.league_members('14a00000-0000-0000-0000-000000000002')),
  array['Eve Fan','Hal Other'], 'LM tv1: L2 lists only L2''s members');
select is((select team_roles from public.league_members('14a00000-0000-0000-0000-000000000002')
            where user_id = '14000000-0000-0000-0000-000000000006'),
  jsonb_build_array(
    jsonb_build_object('team_id', '14d00000-0000-0000-0000-000000000003', 'team_name', 'T3 Hawks', 'role', 'manager')),
  'LM tv1: in L2, only the L2 team role is listed');

-- ============================================================
-- INV. v_invites
-- ============================================================
set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select array_agg(code order by created_at desc) from public.v_invites where league_id = '14a00000-0000-0000-0000-000000000001'),
  array['T2VW1401','TADM1401','MGRT1401','LADM1401','CMSN1401'],
  'INV comm: every L1 invite, newest first');
select is((select count(*)::int from public.v_invites where league_id = '14a00000-0000-0000-0000-000000000002'), 0,
  'INV comm: no L2 invites');
select is((select array[team_name, created_by_name, role] from public.v_invites where code = 'MGRT1401'),
  array['T1 Tigers', 'Bob Admin', 'manager'], 'INV comm: team_name and created_by_name are joined in');
select is((select array[team_name, created_by_name] from public.v_invites where code = 'CMSN1401'),
  array[null, 'Alice Comm'], 'INV comm: a league invite has no team_name');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.v_invites where role = 'commissioner'), 0,
  'INV ladmin: a league_admin sees no commissioner invite through the view');
select is((select array_agg(code order by created_at desc) from public.v_invites),
  array['T2VW1401','TADM1401','MGRT1401','LADM1401'],
  'INV ladmin: sees every invite a league_admin could issue, newest first');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select array_agg(code order by created_at desc) from public.v_invites), array['TADM1401'],
  'INV m1: a manager sees only their team''s non-manager invites');
select is((select created_by_name from public.v_invites where code = 'TADM1401'), 'Alice Comm',
  'INV m1: sees who created it');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000008","role":"authenticated"}';
select is((select array_agg(code order by created_at desc) from public.v_invites), array['T2VW1401'],
  'INV m2: sees the invite they created for their team');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.v_invites), 0, 'INV lview: a league viewer sees no invites');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000009","role":"authenticated"}';
select is((select array_agg(code order by created_at desc) from public.v_invites), array['L2VW1401'],
  'INV other: sees only their own league''s invites');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*)::int from public.v_invites), 0, 'INV nobody: sees no invites');

-- ============================================================
-- PRF. update_my_profile
-- ============================================================
set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000004","role":"authenticated"}';
select lives_ok($$select public.update_my_profile('   Cara V.  ')$$, 'PRF lview: renames themselves');
select is((select display_name from public.profiles where id = '14000000-0000-0000-0000-000000000004'), 'Cara V.',
  'PRF lview: the name is stored trimmed');
select throws_ok($$select public.update_my_profile('')$$, '22023', null, 'PRF: an empty name -> 22023');
select throws_ok($$select public.update_my_profile('    ')$$, '22023', null, 'PRF: a blank name -> 22023');
select throws_ok($$select public.update_my_profile(null)$$, '22023', null, 'PRF: a null name -> 22023');
select throws_ok($$select public.update_my_profile(repeat('x', 61))$$, '22023', null, 'PRF: 61 characters -> 22023');
select lives_ok($$select public.update_my_profile('  ' || repeat('y', 60) || '  ')$$,
  'PRF: 60 characters after trimming is allowed');
select is((select display_name from public.profiles where id = '14000000-0000-0000-0000-000000000004'), repeat('y', 60),
  'PRF: the 60-character name is stored');
select lives_ok($$select public.update_my_profile('Élodie Ñúñez')$$, 'PRF: non-ASCII names are fine');
select is((select display_name from public.profiles where id = '14000000-0000-0000-0000-000000000004'), 'Élodie Ñúñez',
  'PRF: non-ASCII name stored as given');

select is(pg_temp.n_rows($$update public.profiles set display_name = '  Cee  '
                            where id = '14000000-0000-0000-0000-000000000004'$$), 1,
  'PRF guard: a direct UPDATE of display_name is allowed');
select is((select display_name from public.profiles where id = '14000000-0000-0000-0000-000000000004'), 'Cee',
  'PRF guard: and stored trimmed');
select throws_ok($$update public.profiles set display_name = '   ' where id = '14000000-0000-0000-0000-000000000004'$$,
  '22023', null, 'PRF guard: a direct UPDATE to a blank name -> 22023');
select throws_ok($$update public.profiles set display_name = repeat('z', 61) where id = '14000000-0000-0000-0000-000000000004'$$,
  '22023', null, 'PRF guard: a direct UPDATE to 61 characters -> 22023');
select throws_ok($$update public.profiles set display_name = null where id = '14000000-0000-0000-0000-000000000004'$$,
  '22023', null, 'PRF guard: a direct UPDATE to null -> 22023');
select lives_ok($$select public.update_my_profile('Élodie Ñúñez')$$, 'PRF lview: renames back through the RPC');

set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$select public.update_my_profile('Anon')$$, '42501', null, 'PRF: not signed in -> 42501');

set local request.jwt.claims = '{"sub":"14000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select display_name from public.profiles where id = '14000000-0000-0000-0000-000000000002'), 'Alice Comm',
  'PRF: another user''s name is untouched');
select is((select display_name from public.league_members('14a00000-0000-0000-0000-000000000001')
            where user_id = '14000000-0000-0000-0000-000000000004'),
  'Élodie Ñúñez', 'PRF: the new name shows in league_members');

reset role;
select is((select display_name from public.profiles where id = '14000000-0000-0000-0000-000000000005'), 'Dan Mgr',
  'PRF: no other profile changed');

select * from finish();
rollback;
