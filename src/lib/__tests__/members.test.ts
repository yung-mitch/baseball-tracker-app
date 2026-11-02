import type { LeagueMember, LeagueMembership, OrganizationMember } from '@/lib/memberships';
import { makeLeague } from '@/test/personas';
import {
  groupMembers,
  leagueRowActions,
  memberName,
  orgRowActions,
  sortRoles,
  teamRowActions,
  visibleMemberGroups,
  type Caller,
} from '@/lib/members';

const member = (
  id: string,
  league_role: LeagueMember['league_role'],
  team_roles: LeagueMember['team_roles'] = [],
  display_name: string | null = id
): LeagueMember => ({
  user_id: id,
  display_name,
  email: null,
  league_role,
  team_roles,
  inherited_role: null,
  inherited_from: null,
});

const tigers = (role: 'manager' | 'team_admin' | 'viewer') => ({
  team_id: 't1',
  team_name: 'Tigers',
  role,
});
const bears = (role: 'manager' | 'team_admin' | 'viewer') => ({
  team_id: 't2',
  team_name: 'Bears',
  role,
});

const league = (role: LeagueMembership['role'], teams: LeagueMembership['teams'] = []) =>
  makeLeague({ id: 'L', name: 'League', role, teams });

const caller = (
  role: LeagueMembership['role'],
  teams: LeagueMembership['teams'] = [],
  isSuperAdmin = false
): Caller => ({ userId: 'me', isSuperAdmin, league: league(role, teams) });

const commissioner = caller('commissioner');
const leagueAdmin = caller('league_admin');
const superAdmin = caller(null, [], true);
const tigersManager = caller(null, [{ id: 't1', name: 'Tigers', role: 'manager' }]);
const tigersAdmin = caller(null, [{ id: 't1', name: 'Tigers', role: 'team_admin' }]);
const viewer = caller('viewer');

describe('memberName', () => {
  it('falls back from display name to email to a placeholder', () => {
    expect(memberName(member('a', null, [], 'Ann'))).toBe('Ann');
    expect(memberName({ ...member('a', null, [], null), email: 'a@x.io' })).toBe('a@x.io');
    expect(memberName(member('a', null, [], null))).toBe('Unnamed member');
  });
});

describe('groupMembers', () => {
  it('splits league staff, team rosters by team name, and league viewers', () => {
    const rows = [
      member('comm', 'commissioner', [tigers('manager')]),
      member('admin', 'league_admin'),
      member('v', 'viewer', [bears('viewer')]),
      member('m', null, [tigers('team_admin'), bears('manager')]),
    ];

    const groups = groupMembers(rows);

    expect(groups.staff.map((m) => m.user_id)).toEqual(['comm', 'admin']);
    expect(groups.viewers.map((m) => m.user_id)).toEqual(['v']);
    expect(groups.teams.map((t) => t.teamName)).toEqual(['Bears', 'Tigers']);
    expect(groups.teams[0].members.map((r) => [r.member.user_id, r.role])).toEqual([
      ['v', 'viewer'],
      ['m', 'manager'],
    ]);
    expect(groups.teams[1].members.map((r) => [r.member.user_id, r.role])).toEqual([
      ['comm', 'manager'],
      ['m', 'team_admin'],
    ]);
  });

  it('is empty for no members', () => {
    expect(groupMembers([])).toEqual({ inherited: [], staff: [], teams: [], viewers: [] });
  });
});

describe('visibleMemberGroups', () => {
  const groups = groupMembers([
    member('comm', 'commissioner'),
    member('v', 'viewer'),
    member('m', null, [tigers('manager')]),
    member('b', null, [bears('team_admin')]),
  ]);

  it('shows everything to league staff and super admins', () => {
    expect(visibleMemberGroups(groups, commissioner)).toEqual(groups);
    expect(visibleMemberGroups(groups, leagueAdmin)).toEqual(groups);
    expect(visibleMemberGroups(groups, superAdmin)).toEqual(groups);
  });

  it("shows a manager only their own team's rows", () => {
    const visible = visibleMemberGroups(groups, tigersManager);
    expect(visible.staff).toEqual([]);
    expect(visible.viewers).toEqual([]);
    expect(visible.teams.map((t) => t.teamId)).toEqual(['t1']);
  });

  it('shows nothing to team admins and viewers', () => {
    const none = { inherited: [], staff: [], teams: [], viewers: [] };
    expect(visibleMemberGroups(groups, tigersAdmin)).toEqual(none);
    expect(visibleMemberGroups(groups, viewer)).toEqual(none);
  });
});

describe('leagueRowActions', () => {
  it('lets a commissioner set any other league role and remove anyone', () => {
    expect(leagueRowActions(commissioner, member('x', 'commissioner'))).toEqual({
      roles: ['league_admin', 'viewer'],
      canRemove: true,
    });
    expect(leagueRowActions(commissioner, member('x', 'viewer'))).toEqual({
      roles: ['commissioner', 'league_admin'],
      canRemove: true,
    });
  });

  it('gives a super admin commissioner rights', () => {
    expect(leagueRowActions(superAdmin, member('x', 'commissioner'))).toEqual({
      roles: ['league_admin', 'viewer'],
      canRemove: true,
    });
  });

  it('keeps a league admin off commissioner rows and away from the commissioner role', () => {
    expect(leagueRowActions(leagueAdmin, member('x', 'commissioner'))).toEqual({
      roles: [],
      canRemove: false,
    });
    expect(leagueRowActions(leagueAdmin, member('x', 'viewer'))).toEqual({
      roles: ['league_admin'],
      canRemove: true,
    });
    expect(leagueRowActions(leagueAdmin, member('x', 'league_admin'))).toEqual({
      roles: ['viewer'],
      canRemove: true,
    });
  });

  it('gives non-staff nothing but removing themselves', () => {
    expect(leagueRowActions(tigersManager, member('x', 'viewer'))).toEqual({
      roles: [],
      canRemove: false,
    });
    expect(leagueRowActions(viewer, member('me', 'viewer'))).toEqual({
      roles: [],
      canRemove: true,
    });
  });

  it('lets a league admin change or remove themselves', () => {
    expect(leagueRowActions(leagueAdmin, member('me', 'league_admin'))).toEqual({
      roles: ['viewer'],
      canRemove: true,
    });
  });
});

describe('teamRowActions', () => {
  it('lets league staff set any team role and remove anyone', () => {
    expect(teamRowActions(leagueAdmin, member('x', null), 't1', 'manager')).toEqual({
      roles: ['team_admin', 'viewer'],
      canRemove: true,
    });
    expect(teamRowActions(commissioner, member('x', null), 't2', 'viewer')).toEqual({
      roles: ['manager', 'team_admin'],
      canRemove: true,
    });
  });

  it('lets a manager grant only team_admin or viewer on their own team', () => {
    expect(teamRowActions(tigersManager, member('x', null), 't1', 'viewer')).toEqual({
      roles: ['team_admin'],
      canRemove: true,
    });
    expect(teamRowActions(tigersManager, member('x', null), 't1', 'team_admin')).toEqual({
      roles: ['viewer'],
      canRemove: true,
    });
  });

  it('keeps a manager off another manager, but not off themselves', () => {
    expect(teamRowActions(tigersManager, member('x', null), 't1', 'manager')).toEqual({
      roles: [],
      canRemove: false,
    });
    expect(teamRowActions(tigersManager, member('me', null), 't1', 'manager')).toEqual({
      roles: ['team_admin', 'viewer'],
      canRemove: true,
    });
  });

  it("gives a manager nothing on another team, and team admins nothing", () => {
    expect(teamRowActions(tigersManager, member('x', null), 't2', 'viewer')).toEqual({
      roles: [],
      canRemove: false,
    });
    expect(teamRowActions(tigersAdmin, member('x', null), 't1', 'viewer')).toEqual({
      roles: [],
      canRemove: false,
    });
  });

  it('lets anyone remove themselves from a team', () => {
    expect(teamRowActions(tigersAdmin, member('me', null), 't1', 'team_admin')).toEqual({
      roles: [],
      canRemove: true,
    });
  });
});

describe('sortRoles', () => {
  it('orders roles commissioner, league admin, manager, team admin, viewer', () => {
    expect(sortRoles(['viewer', 'team_admin', 'manager', 'league_admin', 'commissioner'])).toEqual([
      'commissioner',
      'league_admin',
      'manager',
      'team_admin',
      'viewer',
    ]);
    expect(sortRoles(['team_admin', 'viewer', 'manager'])).toEqual(['manager', 'team_admin', 'viewer']);
  });

  it('does not change its input', () => {
    const roles = ['viewer', 'manager'];
    sortRoles(roles);
    expect(roles).toEqual(['viewer', 'manager']);
  });
});

describe('inherited organization rows', () => {
  const inherited = (id: string, role: LeagueMember['inherited_role'], direct: LeagueMember['league_role'] = null) => ({
    ...member(id, direct),
    inherited_role: role,
    inherited_from: 'O',
  });

  it('lists everyone with an organization role in their own read-only group', () => {
    const rows = [inherited('owner', 'commissioner'), inherited('ov', 'viewer', 'league_admin'), member('v', 'viewer')];
    const groups = groupMembers(rows);
    expect(groups.inherited.map((m) => m.user_id)).toEqual(['owner', 'ov']);
    // A direct league role still lists (and edits) the direct role; the inherited row never does.
    expect(groups.staff.map((m) => m.user_id)).toEqual(['ov']);
    expect(groups.viewers.map((m) => m.user_id)).toEqual(['v']);
  });

  it('shows the inherited group to league staff only', () => {
    const groups = groupMembers([inherited('owner', 'commissioner')]);
    expect(visibleMemberGroups(groups, commissioner).inherited).toHaveLength(1);
    expect(visibleMemberGroups(groups, tigersManager).inherited).toEqual([]);
  });
});

describe('orgRowActions', () => {
  const orgMember = (id: string, role: OrganizationMember['role']): OrganizationMember => ({
    user_id: id,
    display_name: id,
    email: null,
    role,
  });
  const ladder = (canGrant: (r: string) => boolean, manage = true) => ({
    canManageOrgMembers: manage,
    canGrantOrgRole: canGrant as (r: 'owner' | 'admin' | 'viewer') => boolean,
  });
  const owner = ladder(() => true);
  const admin = ladder((r) => r !== 'owner');
  const viewerOnly = ladder(() => false, false);

  it('lets an owner set any other role and remove anyone', () => {
    expect(orgRowActions(owner, 'me', orgMember('x', 'admin'))).toEqual({
      roles: ['owner', 'viewer'],
      canRemove: true,
    });
    expect(orgRowActions(owner, 'me', orgMember('x', 'owner'))).toEqual({
      roles: ['admin', 'viewer'],
      canRemove: true,
    });
  });

  it('keeps an admin off owners, and off the owner role', () => {
    expect(orgRowActions(admin, 'me', orgMember('x', 'owner'))).toEqual({ roles: [], canRemove: false });
    expect(orgRowActions(admin, 'me', orgMember('x', 'viewer'))).toEqual({ roles: ['admin'], canRemove: true });
    expect(orgRowActions(admin, 'me', orgMember('x', 'admin'))).toEqual({ roles: ['viewer'], canRemove: true });
  });

  it('lets a viewer only leave', () => {
    expect(orgRowActions(viewerOnly, 'me', orgMember('x', 'admin'))).toEqual({ roles: [], canRemove: false });
    expect(orgRowActions(viewerOnly, 'me', orgMember('me', 'viewer'))).toEqual({ roles: [], canRemove: true });
  });
});
