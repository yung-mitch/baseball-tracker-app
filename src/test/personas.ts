import type {
  LeagueMembership,
  LeagueRole,
  OrgRole,
  OrganizationMembership,
  TeamMembership,
} from '@/lib/memberships';

/**
 * A league membership for tests. By default a direct role: `effectiveRole` follows `role` and
 * `roleSource` says `direct` (or null with no role); override any field. The organization id
 * defaults to 'O'.
 */
export function makeLeague(
  over: Partial<LeagueMembership> & Pick<LeagueMembership, 'id'>
): LeagueMembership {
  const role = over.role ?? null;
  return {
    name: over.id,
    organizationId: 'O',
    role,
    effectiveRole: role,
    roleSource: role ? 'direct' : null,
    teams: [],
    ...over,
  };
}

type PersonaShape = {
  /** The direct league role. */
  role: LeagueRole | null;
  /** The effective league role (the higher of the direct role and the mapped organization role). */
  effectiveRole: LeagueRole | null;
  roleSource: LeagueMembership['roleSource'];
  /** The role in the league's organization. */
  orgRole: OrgRole | null;
  teams: TeamMembership[];
};

const direct = (role: LeagueRole | null, teams: TeamMembership[] = []): PersonaShape => ({
  role,
  effectiveRole: role,
  roleSource: role ? 'direct' : null,
  orgRole: null,
  teams,
});

const viaOrg = (orgRole: OrgRole, effectiveRole: LeagueRole): PersonaShape => ({
  role: null,
  effectiveRole,
  roleSource: 'organization',
  orgRole,
  teams: [],
});

/**
 * Role personas for screen tests, as `useLeague()` would return them. Tests mock
 * `@/lib/league-context` and feed `leagueContext(persona)` to it, so the real
 * `usePermissions` runs on top. In the fixtures the home team ("home") scores the game and
 * the away team ("away") does not. Each persona is in one league "L" of organization "O".
 */
export const PERSONAS = {
  /** A league viewer: reads everything, changes nothing. */
  viewer: direct('viewer'),
  /** team_admin of the team that does NOT score the game. */
  awayTeamAdmin: direct(null, [{ id: 'away', name: 'Tigers', role: 'team_admin' }]),
  /** team_admin of the scorer team. */
  homeTeamAdmin: direct(null, [{ id: 'home', name: 'Bears', role: 'team_admin' }]),
  /** team viewer of the scorer team (may invite single-use team viewers while the team's switch is on). */
  homeTeamViewer: direct(null, [{ id: 'home', name: 'Bears', role: 'viewer' }]),
  /** manager of the scorer team. */
  homeManager: direct(null, [{ id: 'home', name: 'Bears', role: 'manager' }]),
  /** manager of the team that does not score the game. */
  awayManager: direct(null, [{ id: 'away', name: 'Tigers', role: 'manager' }]),
  leagueAdmin: direct('league_admin'),
  commissioner: direct('commissioner'),
  /** Organization owner: commissioner of every league in the organization, no league row of its own. */
  orgOwner: viaOrg('owner', 'commissioner'),
  /** Organization admin: league admin of every league in the organization. */
  orgAdmin: viaOrg('admin', 'league_admin'),
  /** Organization viewer: viewer of every league in the organization. */
  orgViewer: viaOrg('viewer', 'viewer'),
} as const satisfies Record<string, PersonaShape>;

export type PersonaName = keyof typeof PERSONAS;

/**
 * The mixed user (G5, Review Focus 1), as `my_memberships` reports them: owner of Ogdenville
 * (so commissioner of its league through the organization), only a direct viewer of the
 * Shelbyville league, direct commissioner of Springfield Minors. In Springfield Majors and the
 * Springfield organization itself they have nothing (so Majors is not listed at all and the
 * Springfield organization role is null).
 */
export const MIXED_USER = {
  organizations: [
    { id: 'og', name: 'Ogdenville', role: 'owner' },
    { id: 'sh', name: 'Shelbyville', role: null },
    { id: 'sp', name: 'Springfield', role: null },
  ] satisfies OrganizationMembership[],
  leagues: [
    makeLeague({
      id: 'og-league',
      name: 'Ogdenville League',
      organizationId: 'og',
      role: null,
      effectiveRole: 'commissioner',
      roleSource: 'organization',
    }),
    makeLeague({ id: 'sh-league', name: 'Shelbyville League', organizationId: 'sh', role: 'viewer' }),
    makeLeague({
      id: 'sp-minors',
      name: 'Springfield Minors',
      organizationId: 'sp',
      role: 'commissioner',
    }),
  ] satisfies LeagueMembership[],
};

/** The value `useLeague()` returns for a persona signed in to league "L" of organization "O". */
export function leagueContext(persona: PersonaName) {
  const { role, effectiveRole, roleSource, orgRole, teams } = PERSONAS[persona];
  const activeLeague: LeagueMembership = {
    id: 'L',
    name: 'Sunday League',
    organizationId: 'O',
    role,
    effectiveRole,
    roleSource,
    teams: teams.map((t) => ({ ...t })),
  };
  const activeOrganization: OrganizationMembership = { id: 'O', name: 'Sunday Org', role: orgRole };
  return {
    memberships: [activeLeague],
    activeLeague,
    organizations: [activeOrganization],
    activeOrganization,
    leaguesInActiveOrg: [activeLeague],
    isSuperAdmin: false,
    setActiveLeague: jest.fn(),
    setActiveOrganization: jest.fn(),
    refresh: jest.fn(),
    loading: false,
    error: null,
  };
}

/** `useLeague()` for the mixed user, working in one of their three organizations. */
export function mixedContext(activeOrganizationId: 'og' | 'sh' | 'sp' = 'og') {
  const activeOrganization = MIXED_USER.organizations.find((o) => o.id === activeOrganizationId)!;
  const leaguesInActiveOrg = MIXED_USER.leagues.filter((l) => l.organizationId === activeOrganizationId);
  return {
    memberships: MIXED_USER.leagues,
    activeLeague: leaguesInActiveOrg[0] ?? null,
    organizations: MIXED_USER.organizations,
    activeOrganization,
    leaguesInActiveOrg,
    isSuperAdmin: false,
    setActiveLeague: jest.fn(),
    setActiveOrganization: jest.fn(),
    refresh: jest.fn(),
    loading: false,
    error: null,
  };
}
