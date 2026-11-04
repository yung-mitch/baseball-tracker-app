import type { LeagueMembership, LeagueRole } from '@/lib/memberships';

/**
 * A league membership for tests, as `my_memberships` reports it: a viewer who is not the
 * original owner and has no default team, unless overridden. The name defaults to the id.
 */
export function makeLeague(
  over: Partial<LeagueMembership> & Pick<LeagueMembership, 'id'>
): LeagueMembership {
  return {
    name: over.id,
    role: 'viewer',
    isOriginalOwner: false,
    myTeamId: null,
    ...over,
  };
}

type PersonaShape = {
  role: LeagueRole | null;
  isOriginalOwner: boolean;
  myTeamId: string | null;
  isSuperAdmin: boolean;
};

/**
 * Role personas for screen tests, as `useLeague()` would return them; they mirror the v2 seed
 * (supabase/seed.sql, password devtest123). Tests mock `@/lib/league-context` and feed
 * `leagueContext(persona)` to it, so the real `usePermissions` runs on top. Each persona is in
 * one league "L". In the fixtures the "home" and "away" teams play the game; the scorer and the
 * viewer have "home" as their default team (the seed's Rockets).
 */
export const PERSONAS = {
  /** super@example.test: owner-equivalent in every league, never the original owner, no membership row. */
  superAdmin: { role: null, isOriginalOwner: false, myTeamId: null, isSuperAdmin: true },
  /** owner@example.test: creator of "Riverside Rec 10U". */
  originalOwner: { role: 'owner', isOriginalOwner: true, myTeamId: null, isSuperAdmin: false },
  /** owner2@example.test: an owner who is not the creator. */
  owner: { role: 'owner', isOriginalOwner: false, myTeamId: null, isSuperAdmin: false },
  /** scorer@example.test: scores any game; default team Rockets. */
  scorer: { role: 'scorer', isOriginalOwner: false, myTeamId: 'home', isSuperAdmin: false },
  /** viewer@example.test: reads everything; default team Rockets. */
  viewer: { role: 'viewer', isOriginalOwner: false, myTeamId: 'home', isSuperAdmin: false },
  /** solo@example.test in Riverside: a viewer there (and the original owner of "Hawks Spring 2026"). */
  soloViewer: { role: 'viewer', isOriginalOwner: false, myTeamId: null, isSuperAdmin: false },
} as const satisfies Record<string, PersonaShape>;

export type PersonaName = keyof typeof PERSONAS;

/** The value `useLeague()` returns for a persona signed in to league "L". */
export function leagueContext(persona: PersonaName) {
  const { role, isOriginalOwner, myTeamId, isSuperAdmin } = PERSONAS[persona];
  const activeLeague: LeagueMembership = {
    id: 'L',
    name: 'Sunday League',
    role,
    isOriginalOwner,
    myTeamId,
  };
  return {
    memberships: [activeLeague],
    activeLeague,
    isSuperAdmin,
    setActiveLeague: jest.fn(),
    refresh: jest.fn(),
    loading: false,
    error: null,
  };
}

/**
 * The solo user (solo@example.test): original owner of Hawks Spring 2026, viewer in Riverside.
 * Used for the "each league is its own scope" cases.
 */
export const SOLO_USER = {
  leagues: [
    makeLeague({ id: 'hawks', name: 'Hawks Spring 2026', role: 'owner', isOriginalOwner: true }),
    makeLeague({ id: 'riverside', name: 'Riverside Rec 10U', role: 'viewer' }),
  ] satisfies LeagueMembership[],
};

/** `useLeague()` for the solo user, working in one of their two leagues. */
export function soloContext(activeLeagueId: 'hawks' | 'riverside' = 'hawks') {
  return {
    memberships: SOLO_USER.leagues,
    activeLeague: SOLO_USER.leagues.find((l) => l.id === activeLeagueId) ?? null,
    isSuperAdmin: false,
    setActiveLeague: jest.fn(),
    refresh: jest.fn(),
    loading: false,
    error: null,
  };
}
