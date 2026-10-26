import type { LeagueMembership } from '@/lib/memberships';

/**
 * Role personas for screen tests, as `useLeague()` would return them. Tests mock
 * `@/lib/league-context` and feed `leagueContext(persona)` to it, so the real
 * `usePermissions` runs on top. In the fixtures the home team ("home") scores the game and
 * the away team ("away") does not.
 */
export const PERSONAS = {
  /** A league viewer: reads everything, changes nothing. */
  viewer: { role: 'viewer', teams: [] },
  /** team_admin of the team that does NOT score the game. */
  awayTeamAdmin: { role: null, teams: [{ id: 'away', name: 'Tigers', role: 'team_admin' }] },
  /** team_admin of the scorer team. */
  homeTeamAdmin: { role: null, teams: [{ id: 'home', name: 'Bears', role: 'team_admin' }] },
  /** manager of the scorer team. */
  homeManager: { role: null, teams: [{ id: 'home', name: 'Bears', role: 'manager' }] },
  /** manager of the team that does not score the game. */
  awayManager: { role: null, teams: [{ id: 'away', name: 'Tigers', role: 'manager' }] },
  leagueAdmin: { role: 'league_admin', teams: [] },
  commissioner: { role: 'commissioner', teams: [] },
} as const satisfies Record<string, Pick<LeagueMembership, 'role'> & { teams: unknown }>;

export type PersonaName = keyof typeof PERSONAS;

/** The value `useLeague()` returns for a persona signed in to league "L". */
export function leagueContext(persona: PersonaName) {
  const { role, teams } = PERSONAS[persona];
  const activeLeague: LeagueMembership = {
    id: 'L',
    name: 'Sunday League',
    role,
    teams: teams.map((t) => ({ ...t })),
  };
  return {
    memberships: [activeLeague],
    activeLeague,
    isSuperAdmin: false,
    setActiveLeague: jest.fn(),
    refresh: jest.fn(),
    loading: false,
    error: null,
  };
}
