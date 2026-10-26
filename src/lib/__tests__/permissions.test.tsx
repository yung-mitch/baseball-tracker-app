import { renderHook } from '@testing-library/react-native';

import { useLeague } from '@/lib/league-context';
import type { LeagueMembership } from '@/lib/memberships';
import { computePermissions, usePermissions, type Permissions } from '@/lib/permissions';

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

type Persona = { league: LeagueMembership | null; isSuperAdmin: boolean };

const inLeague = (
  role: LeagueMembership['role'],
  teams: LeagueMembership['teams'] = []
): LeagueMembership => ({ id: 'league-1', name: 'League', role, teams });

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
  teamAdmin:    [F, F,  F, F,  F, F,  T,  F,  F,  T,  F,  F,  F,  F, F,  F,  F,  F,  F,  F,  F],
  leagueViewer: [F, F,  F, F,  F, F,  F,  F,  F,  F,  F,  F,  F,  F, F,  F,  F,  F,  F,  F,  T],
  teamViewer:   [F, F,  F, F,  F, F,  F,  F,  F,  F,  F,  F,  F,  F, F,  F,  F,  F,  F,  F,  T],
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
    expect(CHECKS[check](computePermissions(league, isSuperAdmin))).toBe(expected);
  });
});

describe('computePermissions: edge cases', () => {
  it('grants nothing without an active league, even to a super admin', () => {
    for (const superAdmin of [false, true]) {
      const p = computePermissions(null, superAdmin);
      for (const check of Object.values(CHECKS)) expect(check(p)).toBe(false);
    }
  });

  it('a league viewer who also manages a team is not viewer-only and manages that team', () => {
    const p = computePermissions(
      inLeague('viewer', [{ id: OWN, name: 'Own', role: 'manager' }]),
      false
    );
    expect(p.isViewerOnly).toBe(false);
    expect(p.canManageTeam(OWN)).toBe(true);
    expect(p.canManageLeague).toBe(false);
  });

  it('a team viewer of the scorer team cannot score', () => {
    const p = computePermissions(PERSONAS.teamViewer.league, false);
    expect(p.canScoreGame(OWN_SCORES)).toBe(false);
  });

  it('staff of each team only touch their own team', () => {
    const p = computePermissions(
      inLeague(null, [
        { id: OWN, name: 'Own', role: 'team_admin' },
        { id: THIRD, name: 'Third', role: 'manager' },
      ]),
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
      const p = computePermissions(PERSONAS[name].league, PERSONAS[name].isSuperAdmin);
      expect(p.canScoreGame(elsewhere)).toBe(false);
      expect(p.canEditLineup(elsewhere, OWN)).toBe(false);
    }
  });

  it('checks a game of the same league as usual', () => {
    const here = { ...OWN_SCORES, leagueId: 'league-1' };
    const p = computePermissions(PERSONAS.teamAdmin.league, false);
    expect(p.canScoreGame(here)).toBe(true);
    expect(p.canEditLineup(here, OWN)).toBe(true);
  });
});

describe('usePermissions', () => {
  it('computes permissions for the active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({
      activeLeague: PERSONAS.teamManager.league,
      isSuperAdmin: false,
    });
    const { result } = await renderHook(() => usePermissions());
    expect(result.current.canManageRoster(OWN)).toBe(true);
    expect(result.current.canManageLeague).toBe(false);
  });

  it('a super admin gets everything in the active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({
      activeLeague: PERSONAS.superAdmin.league,
      isSuperAdmin: true,
    });
    const { result } = await renderHook(() => usePermissions());
    expect(result.current.canManageAccount).toBe(true);
  });
});
