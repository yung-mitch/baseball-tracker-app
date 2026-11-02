import { renderHook } from '@testing-library/react-native';

import { useLeague } from '@/lib/league-context';
import type { LeagueMembership, OrgRole, OrganizationMembership } from '@/lib/memberships';
import { computePermissions, usePermissions, type Permissions } from '@/lib/permissions';
import { MIXED_USER, makeLeague } from '@/test/personas';

jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const OWN = 'team-own';
const OTHER = 'team-other';
const THIRD = 'team-third';

/** A game the persona's own team scores (home team, the default scorer). */
const OWN_SCORES = { scorerTeamId: OWN, homeTeamId: OWN, awayTeamId: OTHER };
/** A game the persona's own team plays in, but the opponent scores. */
const OTHER_SCORES = { scorerTeamId: OTHER, homeTeamId: OTHER, awayTeamId: OWN };
/** A game between two other teams. */
const UNRELATED = { scorerTeamId: OTHER, homeTeamId: OTHER, awayTeamId: THIRD };

type Persona = {
  league: LeagueMembership | null;
  org?: OrganizationMembership | null;
  isSuperAdmin: boolean;
};

const inLeague = (
  role: LeagueMembership['role'],
  teams: LeagueMembership['teams'] = []
): LeagueMembership =>
  makeLeague({ id: 'league-1', name: 'League', organizationId: 'org-1', role, teams });

/** A league reached only through an organization role (effective role from the organization). */
const viaOrg = (effectiveRole: LeagueMembership['effectiveRole']): LeagueMembership =>
  makeLeague({
    id: 'league-1',
    name: 'League',
    organizationId: 'org-1',
    role: null,
    effectiveRole,
    roleSource: 'organization',
  });

const inOrg = (role: OrgRole | null): OrganizationMembership => ({ id: 'org-1', name: 'Org', role });

const PERSONAS = {
  superAdmin: { league: inLeague(null), isSuperAdmin: true },
  commissioner: { league: inLeague('commissioner'), isSuperAdmin: false },
  leagueAdmin: { league: inLeague('league_admin'), isSuperAdmin: false },
  teamManager: {
    league: inLeague(null, [{ id: OWN, name: 'Own', role: 'manager' }]),
    isSuperAdmin: false,
  },
  teamAdmin: {
    league: inLeague(null, [{ id: OWN, name: 'Own', role: 'team_admin' }]),
    isSuperAdmin: false,
  },
  leagueViewer: { league: inLeague('viewer'), isSuperAdmin: false },
  teamViewer: {
    league: inLeague(null, [{ id: OWN, name: 'Own', role: 'viewer' }]),
    isSuperAdmin: false,
  },
  orgOwner: { league: viaOrg('commissioner'), org: inOrg('owner'), isSuperAdmin: false },
  orgAdmin: { league: viaOrg('league_admin'), org: inOrg('admin'), isSuperAdmin: false },
  orgViewer: { league: viaOrg('viewer'), org: inOrg('viewer'), isSuperAdmin: false },
} satisfies Record<string, Persona>;

type PersonaName = keyof typeof PERSONAS;

/** Each check is one cell family of the spec's role matrix. */
const CHECKS: Record<string, (p: Permissions) => boolean> = {
  'canManageLeague': (p) => p.canManageLeague,
  'canManageAccount': (p) => p.canManageAccount,
  'canManageTeam(own)': (p) => p.canManageTeam(OWN),
  'canManageTeam(other)': (p) => p.canManageTeam(OTHER),
  'canManageRoster(own)': (p) => p.canManageRoster(OWN),
  'canManageRoster(other)': (p) => p.canManageRoster(OTHER),
  'canScoreGame(own team scores)': (p) => p.canScoreGame(OWN_SCORES),
  'canScoreGame(opponent scores)': (p) => p.canScoreGame(OTHER_SCORES),
  'canScoreGame(unrelated game)': (p) => p.canScoreGame(UNRELATED),
  'canEditLineup(opponent scores, own lineup)': (p) => p.canEditLineup(OTHER_SCORES, OWN),
  'canEditLineup(opponent scores, opponent lineup)': (p) => p.canEditLineup(OTHER_SCORES, OTHER),
  'canEditLineup(own team scores, opponent lineup)': (p) => p.canEditLineup(OWN_SCORES, OTHER),
  'canEditLineup(unrelated game, own lineup)': (p) => p.canEditLineup(UNRELATED, OWN),
  'canInviteTo(league commissioner)': (p) => p.canInviteTo({ kind: 'league', role: 'commissioner' }),
  'canInviteTo(league league_admin)': (p) => p.canInviteTo({ kind: 'league', role: 'league_admin' }),
  'canInviteTo(league viewer)': (p) => p.canInviteTo({ kind: 'league', role: 'viewer' }),
  'canInviteTo(own team manager)': (p) => p.canInviteTo({ kind: 'team', teamId: OWN, role: 'manager' }),
  'canInviteTo(own team team_admin)': (p) =>
    p.canInviteTo({ kind: 'team', teamId: OWN, role: 'team_admin' }),
  'canInviteTo(own team viewer)': (p) => p.canInviteTo({ kind: 'team', teamId: OWN, role: 'viewer' }),
  'canInviteTo(other team team_admin)': (p) =>
    p.canInviteTo({ kind: 'team', teamId: OTHER, role: 'team_admin' }),
  'isViewerOnly': (p) => p.isViewerOnly,
};

const T = true;
const F = false;

/**
 * Expected value of every check for every persona, in CHECKS order. Mirrors the table in
 * docs/superpowers/specs/2026-10-23-mllb-platform-design.md and the private.* helpers. Lineups
 * (luO, luP, luS, luU): only the team's own staff and league staff, and only for a team in the
 * game; scoring the game gives no right to the other team's lineup (D-43).
 */
const MATRIX: Record<PersonaName, boolean[]> = {
  //            lg acct tm tmO rs rsO scO scP scU luO luP luS luU iC iLA iLV iTM iTA iTV iOT viewer
  superAdmin:   [T, T,  T, T,  T, T,  T,  T,  T,  T,  T,  T,  F,  T, T,  T,  T,  T,  T,  T,  F],
  commissioner: [T, T,  T, T,  T, T,  T,  T,  T,  T,  T,  T,  F,  T, T,  T,  T,  T,  T,  T,  F],
  leagueAdmin:  [T, F,  T, T,  T, T,  T,  T,  T,  T,  T,  T,  F,  F, T,  T,  T,  T,  T,  T,  F],
  teamManager:  [F, F,  T, F,  T, F,  T,  F,  F,  T,  F,  F,  F,  F, F,  F,  F,  T,  T,  F,  F],
  // A team admin and a team viewer may invite viewers to their own team (the viewer tiers, G6).
  teamAdmin:    [F, F,  F, F,  F, F,  T,  F,  F,  T,  F,  F,  F,  F, F,  F,  F,  F,  T,  F,  F],
  leagueViewer: [F, F,  F, F,  F, F,  F,  F,  F,  F,  F,  F,  F,  F, F,  F,  F,  F,  F,  F,  T],
  teamViewer:   [F, F,  F, F,  F, F,  F,  F,  F,  F,  F,  F,  F,  F, F,  F,  F,  F,  T,  F,  T],
  // An organization role acts through the effective league role: owner as commissioner, admin as
  // league admin, viewer as viewer (the same rows as those league roles).
  orgOwner:     [T, T,  T, T,  T, T,  T,  T,  T,  T,  T,  T,  F,  T, T,  T,  T,  T,  T,  T,  F],
  orgAdmin:     [T, F,  T, T,  T, T,  T,  T,  T,  T,  T,  T,  F,  F, T,  T,  T,  T,  T,  T,  F],
  orgViewer:    [F, F,  F, F,  F, F,  F,  F,  F,  F,  F,  F,  F,  F, F,  F,  F,  F,  F,  F,  T],
};

const CELLS = (Object.keys(MATRIX) as PersonaName[]).flatMap((persona) =>
  Object.keys(CHECKS).map((check, i) => [persona, check, MATRIX[persona][i]] as const)
);

describe('computePermissions: role matrix', () => {
  it('has an expected value for every check', () => {
    for (const row of Object.values(MATRIX)) expect(row).toHaveLength(Object.keys(CHECKS).length);
  });

  it.each(CELLS)('%s: %s is %s', (persona, check, expected) => {
    const { league, isSuperAdmin } = PERSONAS[persona];
    const org = (PERSONAS[persona] as Persona).org;
    expect(CHECKS[check](computePermissions(league, org ?? null, isSuperAdmin))).toBe(expected);
  });
});

describe('computePermissions: edge cases', () => {
  it('grants nothing without an active league, even to a super admin', () => {
    for (const superAdmin of [false, true]) {
      const p = computePermissions(null, null, superAdmin);
      for (const check of Object.values(CHECKS)) expect(check(p)).toBe(false);
    }
  });

  it('a league viewer who also manages a team is not viewer-only and manages that team', () => {
    const p = computePermissions(
      inLeague('viewer', [{ id: OWN, name: 'Own', role: 'manager' }]),
      null,
      false
    );
    expect(p.isViewerOnly).toBe(false);
    expect(p.canManageTeam(OWN)).toBe(true);
    expect(p.canManageLeague).toBe(false);
  });

  it('a team viewer of the scorer team cannot score', () => {
    const p = computePermissions(PERSONAS.teamViewer.league, null, false);
    expect(p.canScoreGame(OWN_SCORES)).toBe(false);
  });

  it('staff of each team only touch their own team', () => {
    const p = computePermissions(
      inLeague(null, [
        { id: OWN, name: 'Own', role: 'team_admin' },
        { id: THIRD, name: 'Third', role: 'manager' },
      ]),
      null,
      false
    );
    expect(p.canManageTeam(OWN)).toBe(false);
    expect(p.canManageTeam(THIRD)).toBe(true);
    expect(p.canScoreGame(UNRELATED)).toBe(false);
    expect(p.canEditLineup(UNRELATED, THIRD)).toBe(true);
    expect(p.canEditLineup(UNRELATED, OTHER)).toBe(false);
  });

  it('grants nothing on a game of another league, whatever the role here', () => {
    const elsewhere = { ...OWN_SCORES, leagueId: 'league-2' };
    for (const name of ['superAdmin', 'commissioner', 'teamManager', 'teamAdmin'] as const) {
      const p = computePermissions(PERSONAS[name].league, null, PERSONAS[name].isSuperAdmin);
      expect(p.canScoreGame(elsewhere)).toBe(false);
      expect(p.canEditLineup(elsewhere, OWN)).toBe(false);
    }
  });

  it('checks a game of the same league as usual', () => {
    const here = { ...OWN_SCORES, leagueId: 'league-1' };
    const p = computePermissions(PERSONAS.teamAdmin.league, null, false);
    expect(p.canScoreGame(here)).toBe(true);
    expect(p.canEditLineup(here, OWN)).toBe(true);
  });
});

/** Organization-level checks, one cell family of the Phase 8 matrix. */
const ORG_CHECKS: Record<string, (p: Permissions) => boolean | string | null> = {
  'organizationRole': (p) => p.organizationRole,
  'canManageOrganization': (p) => p.canManageOrganization,
  'canManageOrgMembers': (p) => p.canManageOrgMembers,
  'canManageBilling': (p) => p.canManageBilling,
  'canAddLeague': (p) => p.canAddLeague,
  'canGrantOrgRole(owner)': (p) => p.canGrantOrgRole('owner'),
  'canGrantOrgRole(admin)': (p) => p.canGrantOrgRole('admin'),
  'canGrantOrgRole(viewer)': (p) => p.canGrantOrgRole('viewer'),
};

const ORG_MATRIX: Record<string, (boolean | string | null)[]> = {
  //               role      manage members bill add  gO  gA  gV
  superAdmin:   ['owner',   T, T, T, T, T, T, T],
  orgOwner:     ['owner',   T, T, T, T, T, T, T],
  orgAdmin:     ['admin',   T, T, F, T, F, T, T],
  orgViewer:    ['viewer',  F, F, F, F, F, F, F],
  // League-only roles never give an organization right.
  commissioner: [null,      F, F, F, F, F, F, F],
  leagueAdmin:  [null,      F, F, F, F, F, F, F],
  teamManager:  [null,      F, F, F, F, F, F, F],
  leagueViewer: [null,      F, F, F, F, F, F, F],
};

const ORG_CELLS = Object.keys(ORG_MATRIX).flatMap((persona) =>
  Object.keys(ORG_CHECKS).map((check, i) => [persona, check, ORG_MATRIX[persona][i]] as const)
);

describe('computePermissions: organization matrix', () => {
  it('has an expected value for every check', () => {
    for (const row of Object.values(ORG_MATRIX)) {
      expect(row).toHaveLength(Object.keys(ORG_CHECKS).length);
    }
  });

  it.each(ORG_CELLS)('%s: %s is %s', (persona, check, expected) => {
    const p: Persona = PERSONAS[persona as PersonaName];
    // A super admin has no membership row: the organization is listed with no role.
    const org = p.org ?? inOrg(null);
    expect(ORG_CHECKS[check](computePermissions(p.league, org, p.isSuperAdmin))).toBe(expected);
  });

  it('grants nothing organization-wide without an active organization', () => {
    for (const superAdmin of [false, true]) {
      const p = computePermissions(PERSONAS.commissioner.league, null, superAdmin);
      for (const check of Object.values(ORG_CHECKS)) expect(check(p)).toBeFalsy();
    }
  });

  it('an organization right works with no league in the organization yet', () => {
    const p = computePermissions(null, inOrg('owner'), false);
    expect(p.canAddLeague).toBe(true);
    expect(p.canManageBilling).toBe(true);
    expect(p.canManageLeague).toBe(false);
  });

  it('an organization viewer is viewer-only in its leagues', () => {
    expect(computePermissions(viaOrg('viewer'), inOrg('viewer'), false).isViewerOnly).toBe(true);
  });

  it('a direct league role higher than the organization role wins (effective role)', () => {
    // Organization viewer who is a direct league admin of this league: effective league_admin.
    const league = makeLeague({
      id: 'league-1',
      organizationId: 'org-1',
      role: 'league_admin',
      effectiveRole: 'league_admin',
      roleSource: 'direct',
    });
    const p = computePermissions(league, inOrg('viewer'), false);
    expect(p.canManageLeague).toBe(true);
    expect(p.canManageAccount).toBe(false);
    expect(p.canAddLeague).toBe(false);
    expect(p.canManageBilling).toBe(false);
  });

  it('the direct role field alone grants nothing: the effective role decides', () => {
    const league = makeLeague({ id: 'league-1', role: 'commissioner', effectiveRole: null });
    expect(computePermissions(league, null, false).canManageLeague).toBe(false);
  });
});

/**
 * The mixed user (G5, Review Focus 1): per organization and league, nothing carries over from
 * another scope. Each scope is worked out from that league and that organization only.
 */
describe('computePermissions: mixed user', () => {
  const orgOf = (id: string) => MIXED_USER.organizations.find((o) => o.id === id)!;
  const leagueOf = (id: string) => MIXED_USER.leagues.find((l) => l.id === id)!;

  it('Ogdenville: manages everything', () => {
    const p = computePermissions(leagueOf('og-league'), orgOf('og'), false);
    expect(p.canManageLeague).toBe(true);
    expect(p.canManageAccount).toBe(true);
    expect(p.canManageOrganization).toBe(true);
    expect(p.canManageOrgMembers).toBe(true);
    expect(p.canManageBilling).toBe(true);
    expect(p.canAddLeague).toBe(true);
    expect(p.canGrantOrgRole('owner')).toBe(true);
    expect(p.canInviteTo({ kind: 'league', role: 'commissioner' })).toBe(true);
    expect(p.canScoreGame({ scorerTeamId: OWN })).toBe(true);
    expect(p.organizationRole).toBe('owner');
    expect(p.isViewerOnly).toBe(false);
  });

  it('Shelbyville: can only read', () => {
    const p = computePermissions(leagueOf('sh-league'), orgOf('sh'), false);
    expect(p.isViewerOnly).toBe(true);
    expect(p.canManageLeague).toBe(false);
    expect(p.canManageAccount).toBe(false);
    expect(p.canManageOrganization).toBe(false);
    expect(p.canManageOrgMembers).toBe(false);
    expect(p.canManageBilling).toBe(false);
    expect(p.canAddLeague).toBe(false);
    expect(p.canScoreGame({ scorerTeamId: OWN })).toBe(false);
    expect(p.canManageTeam(OWN)).toBe(false);
    expect(p.canInviteTo({ kind: 'league', role: 'viewer' })).toBe(false);
    expect(p.organizationRole).toBeNull();
  });

  it('Springfield Minors: commissioner of that league only, nothing in the organization', () => {
    const p = computePermissions(leagueOf('sp-minors'), orgOf('sp'), false);
    expect(p.canManageLeague).toBe(true);
    expect(p.canManageAccount).toBe(true);
    expect(p.canInviteTo({ kind: 'league', role: 'commissioner' })).toBe(true);
    expect(p.organizationRole).toBeNull();
    expect(p.canManageOrganization).toBe(false);
    expect(p.canManageOrgMembers).toBe(false);
    expect(p.canManageBilling).toBe(false);
    expect(p.canAddLeague).toBe(false);
    expect(p.canGrantOrgRole('viewer')).toBe(false);
  });

  it('Springfield Majors: no league entry, so nothing in the league or the organization', () => {
    // Majors is not in my_memberships; the Springfield organization is, with no role.
    const p = computePermissions(null, orgOf('sp'), false);
    expect(p.canManageLeague).toBe(false);
    expect(p.canManageAccount).toBe(false);
    expect(p.canScoreGame({ scorerTeamId: OWN })).toBe(false);
    expect(p.canInviteTo({ kind: 'league', role: 'viewer' })).toBe(false);
    expect(p.isViewerOnly).toBe(false);
    expect(p.canManageOrganization).toBe(false);
    expect(p.canAddLeague).toBe(false);
  });

  it('owning Ogdenville gives no billing in Springfield, and the reverse', () => {
    expect(computePermissions(leagueOf('sp-minors'), orgOf('sp'), false).canManageBilling).toBe(false);
    expect(computePermissions(leagueOf('og-league'), orgOf('og'), false).canManageBilling).toBe(true);
  });
});

describe('usePermissions', () => {
  it('computes permissions for the active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({
      activeLeague: PERSONAS.teamManager.league,
      activeOrganization: null,
      isSuperAdmin: false,
    });
    const { result } = await renderHook(() => usePermissions());
    expect(result.current.canManageRoster(OWN)).toBe(true);
    expect(result.current.canManageLeague).toBe(false);
  });

  it('a super admin gets everything in the active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({
      activeLeague: PERSONAS.superAdmin.league,
      activeOrganization: inOrg(null),
      isSuperAdmin: true,
    });
    const { result } = await renderHook(() => usePermissions());
    expect(result.current.canManageAccount).toBe(true);
    expect(result.current.canManageBilling).toBe(true);
  });

  it('exposes the active organization role and organization rights', async () => {
    (useLeague as jest.Mock).mockReturnValue({
      activeLeague: PERSONAS.orgAdmin.league,
      activeOrganization: PERSONAS.orgAdmin.org,
      isSuperAdmin: false,
    });
    const { result } = await renderHook(() => usePermissions());
    expect(result.current.organizationRole).toBe('admin');
    expect(result.current.canAddLeague).toBe(true);
    expect(result.current.canManageBilling).toBe(false);
  });
});

/** The invite ladder (D-75): organization scope, and the viewer tiers on one team only. */
describe('computePermissions: canInviteTo on the ladder', () => {
  it.each([
    ['orgOwner', ['owner', 'admin', 'viewer']],
    ['orgAdmin', ['admin', 'viewer']],
    ['orgViewer', []],
    ['commissioner', []],
    ['leagueAdmin', []],
    ['teamManager', []],
  ] as const)('%s may issue the organization roles %j', (persona, roles) => {
    const { league, isSuperAdmin } = PERSONAS[persona];
    const org = (PERSONAS[persona] as Persona).org ?? inOrg(null);
    const p = computePermissions(league, org, isSuperAdmin);
    for (const role of ['owner', 'admin', 'viewer'] as const) {
      expect(p.canInviteTo({ kind: 'organization', role })).toBe(roles.includes(role as never));
    }
  });

  it('an organization right invites with no league in the organization yet', () => {
    const p = computePermissions(null, inOrg('admin'), false);
    expect(p.canInviteTo({ kind: 'organization', role: 'admin' })).toBe(true);
    expect(p.canInviteTo({ kind: 'organization', role: 'owner' })).toBe(false);
    expect(p.canInviteTo({ kind: 'league', role: 'viewer' })).toBe(false);
  });

  it('a team admin and a team viewer invite only team viewers, only to their own team', () => {
    for (const name of ['teamAdmin', 'teamViewer'] as const) {
      const p = computePermissions(PERSONAS[name].league, null, false);
      expect(p.canInviteTo({ kind: 'team', teamId: OWN, role: 'viewer' })).toBe(true);
      expect(p.canInviteTo({ kind: 'team', teamId: OWN, role: 'team_admin' })).toBe(false);
      expect(p.canInviteTo({ kind: 'team', teamId: OWN, role: 'manager' })).toBe(false);
      expect(p.canInviteTo({ kind: 'team', teamId: OTHER, role: 'viewer' })).toBe(false);
      expect(p.canInviteTo({ kind: 'league', role: 'viewer' })).toBe(false);
    }
  });

  it('a league or organization viewer invites no one', () => {
    for (const name of ['leagueViewer', 'orgViewer'] as const) {
      const org = (PERSONAS[name] as Persona).org ?? null;
      const p = computePermissions(PERSONAS[name].league, org, false);
      expect(p.canInviteTo({ kind: 'team', teamId: OWN, role: 'viewer' })).toBe(false);
      expect(p.canInviteTo({ kind: 'league', role: 'viewer' })).toBe(false);
    }
  });

  it('the mixed user invites to organizations and leagues by scope', () => {
    const og = computePermissions(MIXED_USER.leagues[0], MIXED_USER.organizations[0], false);
    expect(og.canInviteTo({ kind: 'organization', role: 'owner' })).toBe(true);
    expect(og.canInviteTo({ kind: 'league', role: 'commissioner' })).toBe(true);
    const sh = computePermissions(MIXED_USER.leagues[1], MIXED_USER.organizations[1], false);
    expect(sh.canInviteTo({ kind: 'organization', role: 'viewer' })).toBe(false);
    expect(sh.canInviteTo({ kind: 'league', role: 'viewer' })).toBe(false);
    const sp = computePermissions(MIXED_USER.leagues[2], MIXED_USER.organizations[2], false);
    expect(sp.canInviteTo({ kind: 'organization', role: 'viewer' })).toBe(false);
    expect(sp.canInviteTo({ kind: 'league', role: 'commissioner' })).toBe(true);
  });
});
