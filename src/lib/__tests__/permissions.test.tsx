import { renderHook } from '@testing-library/react-native';

import { useLeague } from '@/lib/league-context';
import type { LeagueMembership } from '@/lib/memberships';
import { computePermissions, usePermissions } from '@/lib/permissions';
import { PERSONAS, SOLO_USER, leagueContext, makeLeague, soloContext } from '@/test/personas';

jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const league = (name: keyof typeof PERSONAS): LeagueMembership => leagueContext(name).activeLeague;
const perms = (name: keyof typeof PERSONAS) =>
  computePermissions(league(name), PERSONAS[name].isSuperAdmin);

const HOME = 'home';
const AWAY = 'away';
const OTHER = 'other';
const GAME = { homeTeamId: HOME, awayTeamId: AWAY, leagueId: 'L' };
const NAME_ONLY_GAME = { homeTeamId: HOME, awayTeamId: AWAY };

type Row = {
  persona: keyof typeof PERSONAS;
  role: 'owner' | 'scorer' | 'viewer';
  isOwner: boolean;
  isOriginalOwner: boolean;
  manage: boolean;
  score: boolean;
  deleteLeague: boolean;
  issuable: string[];
  viewerOnly: boolean;
  myTeamId: string | null;
};

const ALL = ['owner', 'scorer', 'viewer'];

const TABLE: Row[] = [
  { persona: 'originalOwner', role: 'owner', isOwner: true, isOriginalOwner: true, manage: true, score: true, deleteLeague: true, issuable: ALL, viewerOnly: false, myTeamId: null },
  { persona: 'owner', role: 'owner', isOwner: true, isOriginalOwner: false, manage: true, score: true, deleteLeague: false, issuable: ALL, viewerOnly: false, myTeamId: null },
  { persona: 'scorer', role: 'scorer', isOwner: false, isOriginalOwner: false, manage: false, score: true, deleteLeague: false, issuable: ['scorer', 'viewer'], viewerOnly: false, myTeamId: 'home' },
  { persona: 'viewer', role: 'viewer', isOwner: false, isOriginalOwner: false, manage: false, score: false, deleteLeague: false, issuable: ['viewer'], viewerOnly: true, myTeamId: 'home' },
  { persona: 'superAdmin', role: 'owner', isOwner: true, isOriginalOwner: false, manage: true, score: true, deleteLeague: true, issuable: ALL, viewerOnly: false, myTeamId: null },
];

describe.each(TABLE)('$persona', (row) => {
  const p = perms(row.persona);

  it('has the right role flags', () => {
    expect(p.role).toBe(row.role);
    expect(p.isOwner).toBe(row.isOwner);
    expect(p.isOriginalOwner).toBe(row.isOriginalOwner);
    expect(p.isViewerOnly).toBe(row.viewerOnly);
    expect(p.myTeamId).toBe(row.myTeamId);
  });

  it('manages the league, its teams and rosters only as an owner', () => {
    expect(p.canManageLeague).toBe(row.manage);
    expect(p.canManageTeam(HOME)).toBe(row.manage);
    expect(p.canManageTeam(OTHER)).toBe(row.manage);
    expect(p.canManageRoster(HOME)).toBe(row.manage);
    expect(p.canManageRoster(OTHER)).toBe(row.manage);
    expect(p.canScheduleGames).toBe(row.manage);
    expect(p.canOverrideRest).toBe(row.manage);
  });

  it('scores any game and edits either lineup as a scorer or owner', () => {
    expect(p.canScoreGame(GAME)).toBe(row.score);
    expect(p.canScoreGame(NAME_ONLY_GAME)).toBe(row.score);
    expect(p.canScoreGame({ leagueId: 'L' })).toBe(row.score);
    expect(p.canEditLineup(GAME, HOME)).toBe(row.score);
    expect(p.canEditLineup(GAME, AWAY)).toBe(row.score);
    expect(p.canStartAdHocGame).toBe(row.score);
  });

  it('sets a default lineup as a scorer or owner', () => {
    expect(p.canEditDefaultLineup).toBe(row.score);
  });

  it('edits a lineup only for a team that plays in the game', () => {
    expect(p.canEditLineup(GAME, OTHER)).toBe(false);
  });

  it('refuses a game of another league', () => {
    expect(p.canScoreGame({ leagueId: 'elsewhere' })).toBe(false);
    expect(p.canEditLineup({ ...GAME, leagueId: 'elsewhere' }, HOME)).toBe(false);
  });

  it('deletes the league only as the original owner or a super admin', () => {
    expect(p.canDeleteLeague).toBe(row.deleteLeague);
  });

  it('issues invites at its own level or below', () => {
    expect(p.issuableRoles).toEqual(row.issuable);
  });
});

describe('no league', () => {
  it.each([false, true])('grants nothing (super admin: %s)', (isSuperAdmin) => {
    const p = computePermissions(null, isSuperAdmin);
    expect(p.role).toBeNull();
    expect(p.isOwner).toBe(false);
    expect(p.isOriginalOwner).toBe(false);
    expect(p.canManageLeague).toBe(false);
    expect(p.canManageTeam(HOME)).toBe(false);
    expect(p.canManageRoster(HOME)).toBe(false);
    expect(p.canScoreGame(GAME)).toBe(false);
    expect(p.canEditLineup(GAME, HOME)).toBe(false);
    expect(p.canStartAdHocGame).toBe(false);
    expect(p.canEditDefaultLineup).toBe(false);
    expect(p.canScheduleGames).toBe(false);
    expect(p.canOverrideRest).toBe(false);
    expect(p.canDeleteLeague).toBe(false);
    expect(p.issuableRoles).toEqual([]);
    expect(p.isViewerOnly).toBe(false);
    expect(p.myTeamId).toBeNull();
  });
});

describe('a super admin who also holds a membership', () => {
  it('keeps the original-owner flag of that membership and the owner rights', () => {
    const p = computePermissions(
      makeLeague({ id: 'L', role: 'owner', isOriginalOwner: true }),
      true
    );
    expect(p.isOriginalOwner).toBe(true);
    expect(p.canDeleteLeague).toBe(true);
    expect(p.isViewerOnly).toBe(false);
  });

  it('is not viewer-only when the stored role is viewer', () => {
    const p = computePermissions(makeLeague({ id: 'L', role: 'viewer' }), true);
    expect(p.role).toBe('owner');
    expect(p.isViewerOnly).toBe(false);
  });
});

describe('each league is its own scope', () => {
  it('owns Hawks, only views Riverside', () => {
    const [hawks, riverside] = SOLO_USER.leagues;
    expect(computePermissions(hawks, false).canManageLeague).toBe(true);
    expect(computePermissions(hawks, false).canDeleteLeague).toBe(true);
    const r = computePermissions(riverside, false);
    expect(r.canManageLeague).toBe(false);
    expect(r.canScoreGame({})).toBe(false);
    expect(r.isViewerOnly).toBe(true);
    expect(r.issuableRoles).toEqual(['viewer']);
  });
});

describe('usePermissions', () => {
  const useLeagueMock = useLeague as jest.Mock;

  it('computes from the active league and super admin flag', async () => {
    useLeagueMock.mockReturnValue(leagueContext('scorer'));
    const { result } = await renderHook(() => usePermissions());
    expect(result.current.role).toBe('scorer');
    expect(result.current.canScoreGame(GAME)).toBe(true);
    expect(result.current.canManageLeague).toBe(false);
  });

  it('follows the league switch', async () => {
    useLeagueMock.mockReturnValue(soloContext('hawks'));
    const { result, rerender } = await renderHook(() => usePermissions());
    expect(result.current.canManageLeague).toBe(true);
    useLeagueMock.mockReturnValue(soloContext('riverside'));
    await rerender({});
    expect(result.current.canManageLeague).toBe(false);
  });

  it('grants nothing without an active league', async () => {
    useLeagueMock.mockReturnValue({ ...leagueContext('owner'), activeLeague: null });
    const { result } = await renderHook(() => usePermissions());
    expect(result.current.canManageLeague).toBe(false);
  });
});
