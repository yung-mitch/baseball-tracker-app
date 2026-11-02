-- ============================================================
-- Invite ladder, viewer-invite caps and the team switch
-- (20261028000600_invite_ladder.sql; spec Phase 8, 8.3; G6, G9; D-75).
--
-- Written against the spec's table in 8.3, not the migration.
--
-- Personas (38000000-0000-0000-0000-0000000000NN):
--   01 super     profiles.is_super_admin
--   02 oowner    owner of P
--   03 oadmin    admin of P
--   04 oviewer   viewer of P
--   05 comm      direct commissioner of PL1 (no organization role)
--   06 ladmin    direct league_admin of PL1
--   07 lview     direct viewer of PL1
--   08 mgr       manager of TP1
--   09 tadm      team_admin of TP1
--   10 tview     viewer of TP1
--   11 qowner    owner of Q (another organization)
--   12 mixed     owner of Ogdenville, viewer in Shelbyville's league,
--                commissioner of Springfield Minors (G5)
--   13 mgr2      manager of TP2 (same league as TP1)
--   14 tview2    viewer of TP2
--   15..17, 19, 21..24  redeemers, no memberships at the start
--   18 nobody    no memberships, ever
--   20 capper    direct league_admin of PL1; fills the 20-invite cap
--
-- Organizations (38b0...0N): P 01, Q 02, Ogdenville 03, Shelbyville 04,
--   Springfield 05.
-- Leagues (38a0...0N): PL1 01, PL2 02 (P); QL 03 (Q); Ogdenville 04;
--   Shelbyville 05; Springfield Majors 06, Minors 07.
-- Teams (38d0...0N): TP1 01, TP2 02 (PL1); TP3 03 (PL2); TQ1 04 (QL).
-- ============================================================

begin;
select plan(309);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000',
       format('38000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid,
       'authenticated', 'authenticated', format('ladder-%s@example.com', lpad(n::text, 2, '0')), 'x', now(), now(), now()
from generate_series(1, 24) as n;

update public.profiles set is_super_admin = true
 where id = '38000000-0000-0000-0000-000000000001';

create function pg_temp.u(n int) returns uuid language sql immutable as $$
  select format('38000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid;
$$;
create function pg_temp.o(n int) returns uuid language sql immutable as $$
  select format('38b00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid;
$$;
create function pg_temp.l(n int) returns uuid language sql immutable as $$
  select format('38a00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid;
$$;
create function pg_temp.t(n int) returns uuid language sql immutable as $$
  select format('38d00000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid;
$$;

-- Run p_sql as persona p_user; 'ok', or the SQLSTATE it raised.
create function pg_temp.as_user(p_user int, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated')::text, true);
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- Read one scalar as postgres (security definer), as text.
create function pg_temp.q(p_sql text) returns text language plpgsql security definer
set search_path = public, pg_temp as $$
declare r text;
begin
  execute 'select (' || p_sql || ')::text' into r;
  return r;
end;
$$;

-- Run an UPDATE as the persona: the rows touched, or the SQLSTATE.
create function pg_temp.upd(p_user int, p_sql text) returns text language plpgsql as $$
declare n int;
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated')::text, true);
  execute p_sql;
  get diagnostics n = row_count;
  return n::text;
exception when others then
  return sqlstate;
end;
$$;

-- ------------------------------------------------------------
-- Fixtures (as postgres)
-- ------------------------------------------------------------
insert into public.organizations (id, name) values
  (pg_temp.o(1), 'Org P'), (pg_temp.o(2), 'Org Q'), (pg_temp.o(3), 'Ogdenville'),
  (pg_temp.o(4), 'Shelbyville'), (pg_temp.o(5), 'Springfield');
insert into public.organization_accounts (organization_id)
select id from public.organizations where id::text like '38b00000-%';

insert into public.leagues (id, name, organization_id) values
  (pg_temp.l(1), 'PL1', pg_temp.o(1)), (pg_temp.l(2), 'PL2', pg_temp.o(1)),
  (pg_temp.l(3), 'QL',  pg_temp.o(2)), (pg_temp.l(4), 'Ogdenville League', pg_temp.o(3)),
  (pg_temp.l(5), 'Shelbyville League', pg_temp.o(4)),
  (pg_temp.l(6), 'Springfield Majors', pg_temp.o(5)), (pg_temp.l(7), 'Springfield Minors', pg_temp.o(5));

insert into public.teams (id, league_id, name) values
  (pg_temp.t(1), pg_temp.l(1), 'TP1'), (pg_temp.t(2), pg_temp.l(1), 'TP2'),
  (pg_temp.t(3), pg_temp.l(2), 'TP3'), (pg_temp.t(4), pg_temp.l(3), 'TQ1');

insert into public.organization_memberships (organization_id, user_id, role) values
  (pg_temp.o(1), pg_temp.u(2), 'owner'), (pg_temp.o(1), pg_temp.u(3), 'admin'),
  (pg_temp.o(1), pg_temp.u(4), 'viewer'), (pg_temp.o(2), pg_temp.u(11), 'owner'),
  (pg_temp.o(3), pg_temp.u(12), 'owner');

insert into public.league_memberships (league_id, user_id, role) values
  (pg_temp.l(1), pg_temp.u(5), 'commissioner'), (pg_temp.l(1), pg_temp.u(6), 'league_admin'),
  (pg_temp.l(1), pg_temp.u(7), 'viewer'),       (pg_temp.l(1), pg_temp.u(20), 'league_admin'),
  (pg_temp.l(5), pg_temp.u(12), 'viewer'),      (pg_temp.l(7), pg_temp.u(12), 'commissioner');

insert into public.team_memberships (team_id, user_id, role) values
  (pg_temp.t(1), pg_temp.u(8), 'manager'), (pg_temp.t(1), pg_temp.u(9), 'team_admin'),
  (pg_temp.t(1), pg_temp.u(10), 'viewer'), (pg_temp.t(2), pg_temp.u(13), 'manager'),
  (pg_temp.t(2), pg_temp.u(14), 'viewer');

-- Targets: key -> (organization, league, team).
create temp table tgt (k text primary key, org uuid, league uuid, team uuid);
grant select on tgt to authenticated;
insert into tgt values
  ('oP', pg_temp.o(1), null, null), ('oQ', pg_temp.o(2), null, null),
  ('oOg', pg_temp.o(3), null, null), ('oSh', pg_temp.o(4), null, null),
  ('oSpr', pg_temp.o(5), null, null),
  ('lP1', null, pg_temp.l(1), null), ('lP2', null, pg_temp.l(2), null),
  ('lQ', null, pg_temp.l(3), null), ('lOg', null, pg_temp.l(4), null),
  ('lSh', null, pg_temp.l(5), null), ('lMaj', null, pg_temp.l(6), null),
  ('lMin', null, pg_temp.l(7), null),
  ('tP1', null, pg_temp.l(1), pg_temp.t(1)), ('tP2', null, pg_temp.l(1), pg_temp.t(2)),
  ('tP3', null, pg_temp.l(2), pg_temp.t(3)), ('tQ1', null, pg_temp.l(3), pg_temp.t(4));

create temp table inv (label text primary key, id uuid not null, code text);
grant select, insert on inv to authenticated;

-- create_invite as persona p_user for target p_key: 'ok' or the SQLSTATE.
-- A label stores the new invite in inv.
create function pg_temp.ci(p_user int, p_key text, p_role text, p_uses int default 1,
                           p_exp interval default '7 days', p_label text default null)
returns text language plpgsql as $$
declare g tgt; v_id uuid; v_code text;
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated')::text, true);
  select * into g from tgt where k = p_key;
  select i.id, i.code into v_id, v_code
    from public.create_invite(p_scope_org := g.org, p_league := g.league, p_team := g.team,
                              p_role := p_role, p_max_uses := p_uses, p_expires_in := p_exp) i;
  if p_label is not null then
    insert into inv (label, id, code) values (p_label, v_id, v_code);
  end if;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- Redeem a labelled invite; the result, or {"err": SQLSTATE}.
create function pg_temp.rd(p_user int, p_label text) returns jsonb language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated')::text, true);
  return public.redeem_invite((select code from inv where label = p_label));
exception when others then
  return jsonb_build_object('err', sqlstate);
end;
$$;

create function pg_temp.rv(p_user int, p_label text) returns text language sql as $$
  select pg_temp.as_user(p_user, format('select public.revoke_invite(%L)', (select id from inv where label = p_label)));
$$;

-- ------------------------------------------------------------
-- Structure (as postgres)
-- ------------------------------------------------------------
select has_column('public', 'invites', 'organization_id', 'invites.organization_id exists');
select col_is_null('public', 'invites', 'league_id', 'invites.league_id is nullable');
select has_function('public', 'create_invite', array['uuid','uuid','uuid','text','integer','interval'],
  'create_invite(p_scope_org, p_league, p_team, p_role, p_max_uses, p_expires_in)');
select hasnt_function('public', 'create_invite', array['uuid','text','uuid','integer','interval'],
  'the old create_invite signature is gone');
select is((select count(*)::int from unnest(array[
    'public.create_invite(uuid,uuid,uuid,text,int,interval)',
    'public.redeem_invite(text)', 'public.revoke_invite(uuid)']::regprocedure[]) f
    where has_function_privilege('anon', f, 'execute')), 0, 'anon cannot execute the invite RPCs');
select is((select count(*)::int from unnest(array[
    'public.create_invite(uuid,uuid,uuid,text,int,interval)',
    'public.redeem_invite(text)', 'public.revoke_invite(uuid)']::regprocedure[]) f
    where has_function_privilege('authenticated', f, 'execute')), 3, 'authenticated can execute them');
select is((select viewer_invites_enabled from public.teams where id = pg_temp.t(1)), true,
  'teams.viewer_invites_enabled defaults to true');

set local role authenticated;

-- ============================================================
-- Not signed in
-- ============================================================
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok(format($$select public.create_invite(p_league := %L, p_role := 'viewer')$$, pg_temp.l(1)),
  '42501', null, 'create_invite requires a signed-in caller');
select throws_ok($$select public.redeem_invite('ABCDEFGH')$$, '42501', null, 'redeem_invite requires a signed-in caller');
select throws_ok(format($$select public.revoke_invite(%L)$$, gen_random_uuid()), '42501', null,
  'revoke_invite requires a signed-in caller');

-- ============================================================
-- The ladder (8.3): every row, allowed and refused.
-- ============================================================
select is(pg_temp.ci(v.u, v.k, v.r), v.e, format('%s issues %s at %s -> %s', v.n, v.r, v.k, v.e))
from (values
  -- Super admin: anything, anywhere.
  (1,'super','oP','owner','ok'), (1,'super','oQ','viewer','ok'), (1,'super','lP1','commissioner','ok'),
  (1,'super','lQ','viewer','ok'), (1,'super','tP1','manager','ok'), (1,'super','tQ1','team_admin','ok'),
  -- Org owner: org owner/admin/viewer; any league or team role in its leagues; nothing elsewhere.
  (2,'oowner','oP','owner','ok'), (2,'oowner','oP','admin','ok'), (2,'oowner','oP','viewer','ok'),
  (2,'oowner','lP1','commissioner','ok'), (2,'oowner','lP1','league_admin','ok'), (2,'oowner','lP1','viewer','ok'),
  (2,'oowner','lP2','commissioner','ok'),
  (2,'oowner','tP1','manager','ok'), (2,'oowner','tP1','team_admin','ok'), (2,'oowner','tP1','viewer','ok'),
  (2,'oowner','tP3','manager','ok'),
  (2,'oowner','oQ','viewer','42501'), (2,'oowner','lQ','viewer','42501'), (2,'oowner','tQ1','viewer','42501'),
  -- Org admin: org admin/viewer; league_admin, viewer, manager, team_admin, team viewer; not owner or commissioner.
  (3,'oadmin','oP','owner','42501'), (3,'oadmin','oP','admin','ok'), (3,'oadmin','oP','viewer','ok'),
  (3,'oadmin','lP1','commissioner','42501'), (3,'oadmin','lP2','commissioner','42501'),
  (3,'oadmin','lP1','league_admin','ok'), (3,'oadmin','lP2','viewer','ok'),
  (3,'oadmin','tP1','manager','ok'), (3,'oadmin','tP1','team_admin','ok'), (3,'oadmin','tP3','viewer','ok'),
  (3,'oadmin','oQ','admin','42501'), (3,'oadmin','lQ','league_admin','42501'), (3,'oadmin','tQ1','manager','42501'),
  -- Org viewer: nothing.
  (4,'oviewer','oP','viewer','42501'), (4,'oviewer','lP1','viewer','42501'), (4,'oviewer','tP1','viewer','42501'),
  -- Commissioner (direct, no organization role): the league row, only in its league.
  (5,'comm','lP1','commissioner','ok'), (5,'comm','lP1','league_admin','ok'), (5,'comm','lP1','viewer','ok'),
  (5,'comm','tP1','manager','ok'), (5,'comm','tP1','team_admin','ok'), (5,'comm','tP1','viewer','ok'),
  (5,'comm','lP2','viewer','42501'), (5,'comm','tP3','viewer','42501'), (5,'comm','oP','viewer','42501'),
  (5,'comm','lQ','viewer','42501'),
  -- League admin: not commissioner.
  (6,'ladmin','lP1','commissioner','42501'), (6,'ladmin','lP1','league_admin','ok'), (6,'ladmin','lP1','viewer','ok'),
  (6,'ladmin','tP1','manager','ok'), (6,'ladmin','tP1','team_admin','ok'), (6,'ladmin','tP1','viewer','ok'),
  (6,'ladmin','lP2','league_admin','42501'), (6,'ladmin','oP','viewer','42501'),
  -- League viewer: nothing.
  (7,'lview','lP1','viewer','42501'), (7,'lview','tP1','viewer','42501'), (7,'lview','lP1','league_admin','42501'),
  -- Team manager: team_admin and team viewer on its own team only.
  (8,'mgr','tP1','manager','42501'), (8,'mgr','tP1','team_admin','ok'), (8,'mgr','tP1','viewer','ok'),
  (8,'mgr','tP2','viewer','42501'), (8,'mgr','tP2','team_admin','42501'), (8,'mgr','tP3','viewer','42501'),
  (8,'mgr','lP1','viewer','42501'), (8,'mgr','oP','viewer','42501'),
  -- Team admin: team viewer only.
  (9,'tadm','tP1','viewer','ok'), (9,'tadm','tP1','team_admin','42501'), (9,'tadm','tP1','manager','42501'),
  (9,'tadm','tP2','viewer','42501'), (9,'tadm','lP1','viewer','42501'), (9,'tadm','oP','viewer','42501'),
  -- Team viewer: team viewer only.
  (10,'tview','tP1','viewer','ok'), (10,'tview','tP1','team_admin','42501'), (10,'tview','tP1','manager','42501'),
  (10,'tview','tP2','viewer','42501'), (10,'tview','lP1','viewer','42501'), (10,'tview','oP','viewer','42501'),
  -- Another organization's owner.
  (11,'qowner','oP','viewer','42501'), (11,'qowner','lP1','viewer','42501'), (11,'qowner','tP1','viewer','42501'),
  (11,'qowner','oQ','owner','ok'), (11,'qowner','lQ','commissioner','ok'), (11,'qowner','tQ1','manager','ok'),
  -- The mixed user (G5): owner of Ogdenville, viewer in Shelbyville, commissioner of Minors.
  (12,'mixed','oOg','owner','ok'), (12,'mixed','lOg','commissioner','ok'),
  (12,'mixed','lSh','viewer','42501'), (12,'mixed','oSh','viewer','42501'),
  (12,'mixed','lMin','commissioner','ok'), (12,'mixed','lMin','viewer','ok'),
  (12,'mixed','lMaj','viewer','42501'), (12,'mixed','oSpr','viewer','42501'),
  (12,'mixed','oP','viewer','42501'),
  -- A manager of another team in the same league.
  (13,'mgr2','tP1','viewer','42501'), (13,'mgr2','tP2','team_admin','ok'),
  -- A team viewer of another team.
  (14,'tview2','tP1','viewer','42501'), (14,'tview2','tP2','viewer','ok'),
  -- Nobody.
  (18,'nobody','oP','viewer','42501'), (18,'nobody','lP1','viewer','42501'), (18,'nobody','tP1','viewer','42501')
) as v(u, n, k, r, e);

-- ------------------------------------------------------------
-- Shape errors (22023 / P0002), not ladder errors.
-- ------------------------------------------------------------
select is(pg_temp.as_user(1, format($$select public.create_invite(p_scope_org := %L, p_role := 'commissioner')$$, pg_temp.o(1))),
  '22023', 'an organization invite with a league role is refused');
select is(pg_temp.as_user(1, format($$select public.create_invite(p_league := %L, p_role := 'owner')$$, pg_temp.l(1))),
  '22023', 'a league invite with an organization role is refused');
select is(pg_temp.as_user(1, format($$select public.create_invite(p_league := %L, p_role := 'manager')$$, pg_temp.l(1))),
  '22023', 'a league invite (no team) with a team-only role is refused');
select is(pg_temp.as_user(1, format($$select public.create_invite(p_league := %L, p_team := %L, p_role := 'commissioner')$$, pg_temp.l(1), pg_temp.t(1))),
  '22023', 'a team invite with a league role is refused');
select is(pg_temp.as_user(1, format($$select public.create_invite(p_scope_org := %L, p_league := %L, p_role := 'viewer')$$, pg_temp.o(1), pg_temp.l(1))),
  '22023', 'organization and league together are refused');
select is(pg_temp.as_user(1, $$select public.create_invite(p_role := 'viewer')$$),
  '22023', 'no organization and no league is refused');
select is(pg_temp.as_user(1, format($$select public.create_invite(p_league := %L, p_team := %L, p_role := 'viewer')$$, pg_temp.l(2), pg_temp.t(1))),
  '22023', 'a team that is not in the league is refused');
select is(pg_temp.as_user(1, format($$select public.create_invite(p_league := %L, p_role := 'viewer')$$, gen_random_uuid())),
  'P0002', 'an unknown league is refused (P0002)');
select is(pg_temp.as_user(1, format($$select public.create_invite(p_scope_org := %L, p_role := 'viewer')$$, gen_random_uuid())),
  'P0002', 'an unknown organization is refused (P0002)');
select is(pg_temp.as_user(1, format($$select public.create_invite(p_league := %L)$$, pg_temp.l(1))),
  '22023', 'a missing role is refused');
select is(pg_temp.ci(8, 'tP1', 'viewer', 501), '22023', 'more than 500 uses is refused even for staff');
select is(pg_temp.ci(8, 'tP1', 'viewer', 0), '22023', 'zero uses is refused');
select is(pg_temp.ci(8, 'tP1', 'viewer', 1, interval '91 days'), '22023', 'an expiry over 90 days is refused even for staff');
select is(pg_temp.ci(8, 'tP1', 'viewer', 1, interval '0'), '22023', 'a zero expiry is refused');

-- ------------------------------------------------------------
-- Stored shape of what was created.
-- ------------------------------------------------------------
select is(pg_temp.ci(2, 'oP', 'admin', 3, interval '10 days', 'shape_org'), 'ok', 'an organization invite is created');
select is(pg_temp.q($$select concat_ws(',', organization_id is not null, league_id is null, team_id is null, role,
  max_uses, created_by = '38000000-0000-0000-0000-000000000002', code ~ '^[A-Z2-9]{8}$') from invites
  where id = (select id from inv where label = 'shape_org')$$),
  't,t,t,admin,3,t,t', 'its row: organization scope only, role, uses, creator, 8-character code');

-- ============================================================
-- Caps (G6): all refusals 22023.
-- ============================================================
select is(pg_temp.ci(10, 'tP1', 'viewer', 2), '22023', 'a team viewer may not issue a 2-use invite');
select is(pg_temp.ci(10, 'tP1', 'viewer', 10), '22023', 'a team viewer may not issue a 10-use invite');
select is(pg_temp.ci(10, 'tP1', 'viewer', 1, interval '15 days'), '22023', 'a team viewer may not issue a 15-day invite');
select is(pg_temp.ci(10, 'tP1', 'viewer', 1, interval '14 days'), 'ok', 'a team viewer may issue a single-use 14-day invite');
select is(pg_temp.ci(10, 'tP1', 'viewer', 1, interval '1 hour'), 'ok', 'and a short one');
select is(pg_temp.as_user(10, format($$select public.create_invite(p_league := %L, p_team := %L, p_role := 'viewer')$$, pg_temp.l(1), pg_temp.t(1))),
  'ok', 'a team viewer may issue with the defaults (single use)');
select is(pg_temp.ci(9, 'tP1', 'viewer', 11), '22023', 'a team admin may not issue an 11-use viewer invite');
select is(pg_temp.ci(9, 'tP1', 'viewer', 100), '22023', 'a team admin may not issue a 100-use viewer invite');
select is(pg_temp.ci(9, 'tP1', 'viewer', 10, interval '15 days'), '22023', 'a team admin may not issue a 15-day invite');
select is(pg_temp.ci(9, 'tP1', 'viewer', 10, interval '14 days'), 'ok', 'a team admin may issue a 10-use 14-day viewer invite');
select is(pg_temp.ci(9, 'tP1', 'viewer', 1), 'ok', 'and a single-use one');
select is(pg_temp.ci(8, 'tP1', 'viewer', 100, interval '60 days'), 'ok', 'a manager is not capped: 100 uses, 60 days');
select is(pg_temp.ci(6, 'lP1', 'viewer', 500, interval '90 days'), 'ok', 'league staff are not capped: 500 uses, 90 days');
select is(pg_temp.ci(6, 'tP1', 'viewer', 50, interval '30 days'), 'ok', 'league staff issuing a team viewer invite are not capped');
select is(pg_temp.ci(2, 'tP1', 'viewer', 50, interval '30 days'), 'ok', 'an organization owner issuing a team viewer invite is not capped');

-- At most 20 open invites per person.
select is((select count(*) filter (where pg_temp.ci(20, 'lP1', 'viewer', 1, interval '7 days', 'cap_' || n) = 'ok'))::int, 20,
  'a person can create 20 open invites')
from generate_series(1, 20) n;
select is(pg_temp.ci(20, 'lP1', 'viewer'), '22023', 'the 21st open invite is refused');
select is(pg_temp.ci(20, 'tP1', 'viewer'), '22023', 'the cap counts every scope');
select is(pg_temp.ci(5, 'lP1', 'viewer'), 'ok', 'the cap is per person');
select is(pg_temp.rv(20, 'cap_1'), 'ok', 'revoking one of them');
select is(pg_temp.ci(20, 'lP1', 'viewer'), 'ok', 'frees a place');
select is(pg_temp.ci(20, 'lP1', 'viewer'), '22023', 'and the 21st is refused again');
select is(pg_temp.rd(24, 'cap_2')->>'changed', 'true', 'one of them is redeemed (single use, now used up)...');
select is(pg_temp.ci(20, 'lP1', 'viewer'), 'ok', '...and a used-up invite no longer counts as open');

-- ============================================================
-- Redemption no-ops and organization invites
-- ============================================================
select is(pg_temp.ci(2, 'oP', 'admin', 2, interval '7 days', 'o_admin'), 'ok', 'owner issues an org admin invite');
select is(pg_temp.ci(2, 'oP', 'owner', 1, interval '7 days', 'o_owner'), 'ok', 'owner issues an org owner invite');
select is(pg_temp.ci(2, 'oP', 'viewer', 5, interval '7 days', 'o_viewer'), 'ok', 'owner issues an org viewer invite');
select is(pg_temp.ci(3, 'oP', 'viewer', 5, interval '7 days', 'o_viewer_oa'), 'ok', 'admin issues an org viewer invite');

select is(pg_temp.rd(15, 'o_viewer'),
  jsonb_build_object('organization_id', pg_temp.o(1), 'league_id', null, 'team_id', null, 'role', 'viewer', 'changed', true),
  'redeeming an org viewer invite returns the organization, role viewer, changed');
select is(pg_temp.q($$select role from organization_memberships where organization_id = '38b00000-0000-0000-0000-000000000001' and user_id = '38000000-0000-0000-0000-000000000015'$$),
  'viewer', 'into organization_memberships');
select is(pg_temp.q($$select count(*) from league_memberships where user_id = '38000000-0000-0000-0000-000000000015'$$),
  '0', 'and not into league_memberships');
select is(pg_temp.rd(15, 'o_admin')->>'role', 'admin', 'redeeming an org admin invite upgrades the organization role');
select is(pg_temp.q($$select role from organization_memberships where organization_id = '38b00000-0000-0000-0000-000000000001' and user_id = '38000000-0000-0000-0000-000000000015'$$),
  'admin', 'the membership is now admin');
select is(pg_temp.rd(15, 'o_viewer_oa'),
  jsonb_build_object('organization_id', pg_temp.o(1), 'league_id', null, 'team_id', null, 'role', 'admin', 'changed', false),
  'redeeming a viewer invite as an admin is a no-op: changed false, role admin');
select is(pg_temp.q($$select role from organization_memberships where organization_id = '38b00000-0000-0000-0000-000000000001' and user_id = '38000000-0000-0000-0000-000000000015'$$),
  'admin', 'the role is not demoted');
select is(pg_temp.q($$select use_count from invites where id = (select id from inv where label = 'o_viewer_oa')$$),
  '0', 'and the no-op does not count a use');
select is(pg_temp.rd(15, 'o_admin')->>'changed', 'false', 'redeeming the same admin invite again is a no-op');
select is(pg_temp.q($$select use_count from invites where id = (select id from inv where label = 'o_admin')$$),
  '1', 'and the use count stays at 1');
select is(pg_temp.rd(16, 'o_owner')->>'role', 'owner', 'redeeming an org owner invite makes an owner');
select is(pg_temp.q($$select role from organization_memberships where organization_id = '38b00000-0000-0000-0000-000000000001' and user_id = '38000000-0000-0000-0000-000000000016'$$),
  'owner', 'in organization_memberships');
select is(pg_temp.rd(15, 'o_viewer')->>'changed', 'false', 'an admin redeeming a viewer invite changes nothing');

-- League invites.
select is(pg_temp.ci(5, 'lP1', 'commissioner', 1, interval '7 days', 'l_comm'), 'ok', 'commissioner issues a commissioner invite');
select is(pg_temp.ci(6, 'lP1', 'league_admin', 3, interval '7 days', 'l_la'), 'ok', 'league admin issues a league_admin invite');
select is(pg_temp.ci(6, 'lP1', 'viewer', 5, interval '7 days', 'l_view'), 'ok', 'league admin issues a viewer invite');
select is(pg_temp.rd(17, 'l_la'),
  jsonb_build_object('organization_id', pg_temp.o(1), 'league_id', pg_temp.l(1), 'team_id', null, 'role', 'league_admin', 'changed', true),
  'redeeming a league_admin invite: league_admin, changed, with the organization');
select is(pg_temp.rd(17, 'l_view')->>'changed', 'false', 'a league_admin redeeming a viewer invite is a no-op');
select is(pg_temp.q($$select role from league_memberships where league_id = '38a00000-0000-0000-0000-000000000001' and user_id = '38000000-0000-0000-0000-000000000017'$$),
  'league_admin', 'the role is not demoted');
select is(pg_temp.rd(17, 'l_comm')->>'role', 'commissioner', 'a league_admin can be upgraded to commissioner');
select is(pg_temp.rd(19, 'l_view')->>'changed', 'true', 'a newcomer redeems a viewer invite');
select is(pg_temp.q($$select use_count from invites where id = (select id from inv where label = 'l_view')$$), '1',
  'one use counted');
-- Roles held through the organization count.
select is(pg_temp.rd(15, 'l_view')->>'changed', 'false', 'an org admin (effective league_admin) redeeming a viewer invite: no-op');
select is(pg_temp.q($$select count(*) from league_memberships where league_id = '38a00000-0000-0000-0000-000000000001' and user_id = '38000000-0000-0000-0000-000000000015'$$),
  '0', 'no league membership is created for it');
select is(pg_temp.rd(4, 'l_view')->>'changed', 'false', 'an org viewer redeeming a league viewer invite: no-op');
select is(pg_temp.rd(2, 'l_la')->>'changed', 'false', 'an org owner redeeming a league_admin invite: no-op');
select is(pg_temp.rd(5, 'l_view')->>'changed', 'false', 'a commissioner redeeming a viewer invite: no-op');
select is(pg_temp.q($$select use_count from invites where id = (select id from inv where label = 'l_view')$$), '1',
  'none of the no-ops counted a use on l_view');
select is(pg_temp.q($$select use_count from invites where id = (select id from inv where label = 'l_la')$$), '1',
  'nor on l_la');

-- Team invites.
select is(pg_temp.ci(8, 'tP1', 'team_admin', 3, interval '7 days', 'tm_ta'), 'ok', 'manager issues a team_admin invite');
select is(pg_temp.ci(8, 'tP1', 'viewer', 3, interval '7 days', 'tm_v'), 'ok', 'manager issues a viewer invite');
select is(pg_temp.rd(10, 'tm_v'),
  jsonb_build_object('organization_id', pg_temp.o(1), 'league_id', pg_temp.l(1), 'team_id', pg_temp.t(1), 'role', 'viewer', 'changed', false),
  'a team viewer redeeming a viewer invite: no-op');
select is(pg_temp.rd(9, 'tm_v')->>'changed', 'false', 'a team admin redeeming a viewer invite: no-op');
select is(pg_temp.rd(8, 'tm_ta')->>'role', 'manager', 'a manager redeeming a team_admin invite stays manager');
select is(pg_temp.rd(8, 'tm_ta')->>'changed', 'false', '...with changed false');
select is(pg_temp.q($$select role from team_memberships where team_id = '38d00000-0000-0000-0000-000000000001' and user_id = '38000000-0000-0000-0000-000000000008'$$),
  'manager', 'the manager is not demoted');
select is(pg_temp.q($$select use_count from invites where id = (select id from inv where label = 'tm_v')$$), '0',
  'no use was counted for the no-ops');
select is(pg_temp.rd(21, 'tm_ta')->>'changed', 'true', 'a newcomer redeems a team_admin invite');
select is(pg_temp.rd(21, 'tm_v')->>'changed', 'false', 'then a viewer invite for the same team: no-op');
select is(pg_temp.q($$select role from team_memberships where team_id = '38d00000-0000-0000-0000-000000000001' and user_id = '38000000-0000-0000-0000-000000000021'$$),
  'team_admin', 'still team_admin');

-- Per-scope roles (G5): a role in another team or organization is not "held" here.
select is(pg_temp.rd(14, 'tm_v')->>'changed', 'true', 'a viewer of TP2 redeems a TP1 viewer invite: it counts, the role is per team');
select is(pg_temp.q($$select count(*) from team_memberships where user_id = '38000000-0000-0000-0000-000000000014'$$), '2',
  'and the TP2 membership is untouched');
select is(pg_temp.rd(11, 'o_viewer')->>'changed', 'true', 'an owner of Q redeems a P viewer invite: Q ownership does not count');
select is(pg_temp.q($$select count(*) from organization_memberships where user_id = '38000000-0000-0000-0000-000000000011'$$), '2',
  'two organization memberships');

-- ============================================================
-- The switch (G6)
-- ============================================================
-- Who may write teams.viewer_invites_enabled.
select is(pg_temp.upd(9,  format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '0', 'a team admin cannot turn the switch off');
select is(pg_temp.upd(10, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '0', 'a team viewer cannot');
select is(pg_temp.upd(7,  format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '0', 'a league viewer cannot');
select is(pg_temp.upd(4,  format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '0', 'an org viewer cannot');
select is(pg_temp.upd(11, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '0', 'an owner of another organization cannot');
select is(pg_temp.upd(13, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '0', 'the manager of another team cannot');
select is(pg_temp.upd(18, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '0', 'an outsider cannot');
select is(pg_temp.q($$select viewer_invites_enabled from teams where id = '38d00000-0000-0000-0000-000000000001'$$), 'true',
  'and the switch is still on');
select is(pg_temp.upd(8, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '1', 'the manager turns it off');
select is(pg_temp.upd(8, format($$update public.teams set viewer_invites_enabled = true where id = %L$$, pg_temp.t(1))), '1', 'and on');
select is(pg_temp.upd(6, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '1', 'a league admin turns it off');
select is(pg_temp.upd(6, format($$update public.teams set viewer_invites_enabled = true where id = %L$$, pg_temp.t(1))), '1', 'and on');
select is(pg_temp.upd(5, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '1', 'a commissioner turns it off');
select is(pg_temp.upd(5, format($$update public.teams set viewer_invites_enabled = true where id = %L$$, pg_temp.t(1))), '1', 'and on');
select is(pg_temp.upd(2, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '1', 'an organization owner turns it off');
select is(pg_temp.upd(2, format($$update public.teams set viewer_invites_enabled = true where id = %L$$, pg_temp.t(1))), '1', 'and on');
select is(pg_temp.upd(3, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '1', 'an organization admin turns it off');
select is(pg_temp.upd(3, format($$update public.teams set viewer_invites_enabled = true where id = %L$$, pg_temp.t(1))), '1', 'and on');
select is(pg_temp.upd(1, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '1', 'a super admin turns it off');
select is(pg_temp.upd(1, format($$update public.teams set viewer_invites_enabled = true where id = %L$$, pg_temp.t(1))), '1', 'and on');

-- Open viewer-issued and staff-issued team viewer invites, while on.
select is(pg_temp.ci(9, 'tP1', 'viewer', 3, interval '7 days', 'sw_ta'), 'ok', 'switch on: a team admin issues a viewer invite');
select is(pg_temp.ci(10, 'tP1', 'viewer', 1, interval '7 days', 'sw_tv'), 'ok', 'switch on: a team viewer issues a viewer invite');
select is(pg_temp.ci(8, 'tP1', 'viewer', 3, interval '7 days', 'sw_mg'), 'ok', 'switch on: the manager issues a viewer invite');
select is(pg_temp.ci(6, 'tP1', 'viewer', 3, interval '7 days', 'sw_la'), 'ok', 'switch on: league staff issue a viewer invite');
select is(pg_temp.ci(14, 'tP2', 'viewer', 1, interval '7 days', 'sw_other'), 'ok', 'switch on: a viewer of TP2 issues a TP2 viewer invite');

select is(pg_temp.upd(8, format($$update public.teams set viewer_invites_enabled = false where id = %L$$, pg_temp.t(1))), '1', 'the manager turns the switch off');

set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000009","role":"authenticated"}';
select throws_ok(format($$select public.create_invite(p_league := %L, p_team := %L, p_role := 'viewer', p_max_uses := 1)$$, pg_temp.l(1), pg_temp.t(1)),
  '55000', 'viewer invites are turned off for this team', 'switch off: a team admin cannot issue (55000, pinned phrase)');
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000010","role":"authenticated"}';
select throws_ok(format($$select public.create_invite(p_league := %L, p_team := %L, p_role := 'viewer')$$, pg_temp.l(1), pg_temp.t(1)),
  '55000', 'viewer invites are turned off for this team', 'switch off: a team viewer cannot issue (55000, pinned phrase)');
select is(pg_temp.ci(9, 'tP1', 'team_admin'), '42501', 'switch off: a team admin asking for a higher role is still a ladder refusal');

set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000022","role":"authenticated"}';
select throws_ok(format($$select public.redeem_invite(%L)$$, (select code from inv where label = 'sw_ta')),
  '55000', 'viewer invites are turned off for this team', 'switch off: a team admin''s open invite cannot be redeemed (pinned phrase)');
select throws_ok(format($$select public.redeem_invite(%L)$$, (select code from inv where label = 'sw_tv')),
  '55000', 'viewer invites are turned off for this team', 'switch off: a team viewer''s open invite cannot be redeemed');
select is(pg_temp.q($$select concat(use_count, '/', (select count(*) from team_memberships where user_id = '38000000-0000-0000-0000-000000000022')) from invites where id = (select id from inv where label = 'sw_ta')$$),
  '0/0', 'the refused redemption counted no use and added no membership');
select is(pg_temp.rd(22, 'sw_mg')->>'changed', 'true', 'switch off: the manager''s viewer invite still redeems');
select is(pg_temp.rd(23, 'sw_la')->>'changed', 'true', 'switch off: league staff''s viewer invite still redeems');
select is(pg_temp.ci(8, 'tP1', 'viewer', 5, interval '7 days', 'sw_mg2'), 'ok', 'switch off: the manager can still issue');
select is(pg_temp.ci(8, 'tP1', 'team_admin', 1, interval '7 days', 'sw_mgta'), 'ok', 'switch off: the manager can still issue team_admin');
select is(pg_temp.ci(6, 'tP1', 'viewer', 5, interval '7 days', 'sw_la2'), 'ok', 'switch off: league staff can still issue');
select is(pg_temp.ci(2, 'tP1', 'viewer', 5, interval '7 days', 'sw_oo2'), 'ok', 'switch off: an org owner can still issue');
select is(pg_temp.ci(14, 'tP2', 'viewer', 1), 'ok', 'switch off for TP1 does not affect TP2: its viewer can still issue');
select is(pg_temp.rd(24, 'sw_other')->>'changed', 'true', '...and its viewer invites still redeem');
select is(pg_temp.rd(24, 'sw_mgta')->>'role', 'team_admin', 'switch off: a manager-issued team_admin invite redeems');

-- Turned back on: restored.
select is(pg_temp.upd(5, format($$update public.teams set viewer_invites_enabled = true where id = %L$$, pg_temp.t(1))), '1', 'league staff turn the switch back on');
select is(pg_temp.ci(9, 'tP1', 'viewer', 3), 'ok', 'switch on again: a team admin can issue');
select is(pg_temp.ci(10, 'tP1', 'viewer', 1), 'ok', 'switch on again: a team viewer can issue');
select is(pg_temp.rd(19, 'sw_ta')->>'changed', 'true', 'switch on again: the team admin''s open invite redeems');
select is(pg_temp.q($$select use_count from invites where id = (select id from inv where label = 'sw_ta')$$), '1', 'one use counted on sw_ta');

-- A forwarded single-use viewer code works once, then is used up.
select is(pg_temp.rd(16, 'sw_tv')->>'changed', 'true', 'a parent redeems the team viewer''s single-use code once');
select is(pg_temp.rd(21, 'sw_tv')->>'err', '22023', 'and a second person is refused: used up');

-- ============================================================
-- Revoking, and who may see what
-- ============================================================
select is(pg_temp.ci(2, 'oP', 'viewer', 5, interval '7 days', 'ro_a'), 'ok', 'owner issues an org invite to revoke');
select is(pg_temp.ci(3, 'oP', 'admin', 5, interval '7 days', 'ro_b'), 'ok', 'admin issues an org invite to revoke');
select is(pg_temp.rv(4, 'ro_a'), '42501', 'an org viewer cannot revoke an org invite');
select is(pg_temp.rv(11, 'ro_a'), '42501', 'another organization''s owner cannot');
select is(pg_temp.rv(5, 'ro_a'), '42501', 'a commissioner cannot revoke an organization invite');
select is(pg_temp.rv(6, 'ro_a'), '42501', 'a league admin cannot');
select is(pg_temp.rv(8, 'ro_a'), '42501', 'a team manager cannot');
select is(pg_temp.rv(9, 'ro_a'), '42501', 'a team admin cannot');
select is(pg_temp.rv(18, 'ro_a'), '42501', 'an outsider cannot');
select is(pg_temp.rv(12, 'ro_a'), '42501', 'the mixed user (owner elsewhere) cannot');
select is(pg_temp.rv(3, 'ro_a'), 'ok', 'an org admin revokes an org invite issued by the owner');
select is(pg_temp.rv(2, 'ro_b'), 'ok', 'an owner revokes an org invite issued by an admin');
select is(pg_temp.rd(18, 'ro_a')->>'err', '22023', 'a revoked org invite cannot be redeemed');
select is(pg_temp.ci(2, 'oP', 'viewer', 1, interval '7 days', 'ro_c'), 'ok', 'owner issues another');
select is(pg_temp.rv(2, 'ro_c'), 'ok', 'the creator revokes their own invite');
select is(pg_temp.rv(1, 'ro_c'), 'ok', 'revoking again is harmless');
select is(pg_temp.as_user(2, format($$select public.revoke_invite(%L)$$, gen_random_uuid())), 'P0002', 'revoking an unknown invite is P0002');

-- Team and league invites.
select is(pg_temp.ci(10, 'tP1', 'viewer', 1, interval '7 days', 'rt_1'), 'ok', 'a team viewer issues an invite to revoke');
select is(pg_temp.ci(10, 'tP1', 'viewer', 1, interval '7 days', 'rt_2'), 'ok', 'and another');
select is(pg_temp.ci(10, 'tP1', 'viewer', 1, interval '7 days', 'rt_3'), 'ok', 'and another');
select is(pg_temp.ci(10, 'tP1', 'viewer', 1, interval '7 days', 'rt_4'), 'ok', 'and another');
select is(pg_temp.ci(10, 'tP1', 'viewer', 1, interval '7 days', 'rt_5'), 'ok', 'and another');
select is(pg_temp.rv(9, 'rt_1'), '42501', 'a team admin cannot revoke a team viewer''s invite');
select is(pg_temp.rv(14, 'rt_1'), '42501', 'a viewer of another team cannot');
select is(pg_temp.rv(13, 'rt_1'), '42501', 'the manager of another team cannot');
select is(pg_temp.rv(7, 'rt_1'), '42501', 'a league viewer cannot');
select is(pg_temp.rv(11, 'rt_1'), '42501', 'another organization''s owner cannot');
select is(pg_temp.rv(4, 'rt_1'), '42501', 'an organization viewer cannot');
select is(pg_temp.rv(18, 'rt_1'), '42501', 'an outsider cannot');
select is(pg_temp.rv(8, 'rt_1'), 'ok', 'the team''s manager revokes it');
select is(pg_temp.rv(10, 'rt_2'), 'ok', 'the creator revokes their own');
select is(pg_temp.rv(5, 'rt_3'), 'ok', 'a commissioner revokes it');
select is(pg_temp.rv(2, 'rt_4'), 'ok', 'an organization owner revokes it');
select is(pg_temp.rv(3, 'rt_5'), 'ok', 'an organization admin revokes it');
select is(pg_temp.rd(18, 'rt_1')->>'err', '22023', 'a revoked team invite cannot be redeemed');
select is(pg_temp.ci(6, 'lP1', 'viewer', 1, interval '7 days', 'rl_1'), 'ok', 'a league admin issues a league invite to revoke');
select is(pg_temp.rv(7, 'rl_1'), '42501', 'a league viewer cannot revoke it');
select is(pg_temp.rv(8, 'rl_1'), '42501', 'a team manager cannot revoke a league invite');
select is(pg_temp.rv(5, 'rl_1'), 'ok', 'a commissioner revokes it');

-- Visibility: v_invites.
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*)::int from public.v_invites where created_by <> pg_temp.u(10)), 0,
  'a team viewer sees only their own invites');
select ok((select count(*)::int from public.v_invites) > 0, 'a team viewer sees their own invites');
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000009","role":"authenticated"}';
select is((select count(*)::int from public.v_invites where created_by <> pg_temp.u(9)), 0, 'a team admin sees only their own invites');
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000008","role":"authenticated"}';
select ok((select count(*) from public.v_invites where created_by = pg_temp.u(10) and team_id = pg_temp.t(1)) > 0,
  'the team manager sees team viewers'' invites, with their codes');
select is((select count(*)::int from public.v_invites where team_id is distinct from pg_temp.t(1) and created_by <> pg_temp.u(8)), 0,
  'but nothing outside their team');
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.v_invites), 0, 'an organization viewer sees no invites');
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000007","role":"authenticated"}';
select is((select count(*)::int from public.v_invites), 0, 'a league viewer sees no invites');
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000011","role":"authenticated"}';
select is((select count(*)::int from public.v_invites where organization_id = pg_temp.o(1) or league_id in (pg_temp.l(1), pg_temp.l(2))), 0,
  'another organization''s owner sees none of P''s invites');
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.v_invites where organization_id is not null), 0, 'a commissioner does not see organization invites');
select ok((select count(*) from public.v_invites where league_id = pg_temp.l(1)) > 0, 'a commissioner sees the league''s invites');
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000003","role":"authenticated"}';
select ok((select count(*) from public.v_invites where organization_id = pg_temp.o(1)) > 0, 'an organization admin sees organization invites');
select ok((select count(*) from public.v_invites where league_id = pg_temp.l(1)) > 0, 'and the leagues'' invites');
set local request.jwt.claims = '{"sub":"38000000-0000-0000-0000-000000000012","role":"authenticated"}';
select is((select count(*)::int from public.v_invites where organization_id = pg_temp.o(1) or league_id = pg_temp.l(1)), 0,
  'the mixed user sees none of P''s invites');

-- ============================================================
-- The scope CHECK (as postgres)
-- ============================================================
reset role;
select throws_ok(format($$insert into public.invites (code, organization_id, league_id, role) values ('CHK00001', %L, %L, 'viewer')$$, pg_temp.o(1), pg_temp.l(1)),
  '23514', null, 'CHECK: organization and league together');
select throws_ok($$insert into public.invites (code, role) values ('CHK00002', 'viewer')$$,
  '23514', null, 'CHECK: no scope at all');
select throws_ok(format($$insert into public.invites (code, organization_id, role) values ('CHK00003', %L, 'commissioner')$$, pg_temp.o(1)),
  '23514', null, 'CHECK: organization invite with a league role');
select throws_ok(format($$insert into public.invites (code, organization_id, role) values ('CHK00004', %L, 'manager')$$, pg_temp.o(1)),
  '23514', null, 'CHECK: organization invite with a team role');
select throws_ok(format($$insert into public.invites (code, league_id, role) values ('CHK00005', %L, 'owner')$$, pg_temp.l(1)),
  '23514', null, 'CHECK: league invite with an organization role');
select throws_ok(format($$insert into public.invites (code, league_id, role) values ('CHK00006', %L, 'manager')$$, pg_temp.l(1)),
  '23514', null, 'CHECK: league invite with a team role');
select throws_ok(format($$insert into public.invites (code, league_id, team_id, role) values ('CHK00007', %L, %L, 'commissioner')$$, pg_temp.l(1), pg_temp.t(1)),
  '23514', null, 'CHECK: team invite with a league role');
select throws_ok(format($$insert into public.invites (code, organization_id, team_id, role) values ('CHK00008', %L, %L, 'viewer')$$, pg_temp.o(1), pg_temp.t(1)),
  '23514', null, 'CHECK: organization with a team');
select throws_ok(format($$insert into public.invites (code, team_id, role) values ('CHK00009', %L, 'viewer')$$, pg_temp.t(1)),
  '23514', null, 'CHECK: a team without a league');
select lives_ok(format($$insert into public.invites (code, organization_id, role) values ('CHK00010', %L, 'owner')$$, pg_temp.o(1)),
  'an organization-only owner invite is valid');
select lives_ok(format($$insert into public.invites (code, league_id, role) values ('CHK00011', %L, 'commissioner')$$, pg_temp.l(1)),
  'a league-only commissioner invite is valid');
select lives_ok(format($$insert into public.invites (code, league_id, team_id, role) values ('CHK00012', %L, %L, 'manager')$$, pg_temp.l(1), pg_temp.t(1)),
  'a league and team manager invite is valid');

select * from finish();
rollback;
