import {
  LEAGUE_ROLES,
  activeLeagueStorageKey,
  leagueRoleRank,
  parseMemberships,
  pickActiveLeague,
  resolveMyTeamId,
  type LeagueMembership,
} from '@/lib/memberships';
import { makeLeague } from '@/test/personas';

/** A raw league as my_memberships returns it. */
const raw = (over: Record<string, unknown> = {}) => ({
  league_id: 'l1',
  league_name: 'Alpha',
  role: 'viewer',
  is_original_owner: false,
  my_team_id: null,
  ...over,
});

describe('parseMemberships', () => {
  it('maps the my_memberships payload of the v2 personas', () => {
    expect(
      parseMemberships({
        is_super_admin: false,
        leagues: [
          raw({ league_id: 'l1', league_name: 'Hawks Spring 2026', role: 'owner', is_original_owner: true }),
          raw({ league_id: 'l2', league_name: 'Riverside Rec 10U', role: 'scorer', my_team_id: 't1' }),
        ],
      })
    ).toEqual({
      isSuperAdmin: false,
      leagues: [
        { id: 'l1', name: 'Hawks Spring 2026', role: 'owner', isOriginalOwner: true, myTeamId: null },
        { id: 'l2', name: 'Riverside Rec 10U', role: 'scorer', isOriginalOwner: false, myTeamId: 't1' },
      ],
    });
  });

  it('reads a super admin with no membership row as a null role', () => {
    expect(parseMemberships({ is_super_admin: true, leagues: [raw({ role: null })] })).toEqual({
      isSuperAdmin: true,
      leagues: [{ id: 'l1', name: 'Alpha', role: null, isOriginalOwner: false, myTeamId: null }],
    });
  });

  it('reads an unknown role as null, never a guess', () => {
    expect(parseMemberships({ leagues: [raw({ role: 'commissioner' })] }).leagues[0].role).toBeNull();
    expect(parseMemberships({ leagues: [raw({ role: 7 })] }).leagues[0].role).toBeNull();
  });

  it('is the original owner only when the flag is exactly true', () => {
    expect(parseMemberships({ leagues: [raw({ is_original_owner: 'yes' })] }).leagues[0].isOriginalOwner).toBe(
      false
    );
    expect(parseMemberships({ leagues: [raw({ is_original_owner: true })] }).leagues[0].isOriginalOwner).toBe(
      true
    );
  });

  it('reads a missing or non-string my_team_id as null', () => {
    expect(parseMemberships({ leagues: [raw({ my_team_id: undefined })] }).leagues[0].myTeamId).toBeNull();
    expect(parseMemberships({ leagues: [raw({ my_team_id: 5 })] }).leagues[0].myTeamId).toBeNull();
  });

  it('drops a league without a string id and name', () => {
    expect(
      parseMemberships({
        leagues: [raw({ league_id: 1 }), raw({ league_name: null }), 'x', null, raw({ league_id: 'ok' })],
      }).leagues.map((l) => l.id)
    ).toEqual(['ok']);
  });

  it('super admin is true only when the flag is exactly true', () => {
    expect(parseMemberships({ is_super_admin: 'true', leagues: [] }).isSuperAdmin).toBe(false);
    expect(parseMemberships({ leagues: [] }).isSuperAdmin).toBe(false);
  });

  it.each([null, undefined, 'x', 5, [], { leagues: 'nope' }])(
    'reads a malformed payload (%p) as no memberships',
    (json) => {
      expect(parseMemberships(json)).toEqual({ isSuperAdmin: false, leagues: [] });
    }
  );

  it('does not read the old organization-based shape', () => {
    // v1 leagues carried id and name; the v2 payload names them league_id and league_name.
    expect(
      parseMemberships({ organizations: [{ id: 'o', name: 'O', role: 'owner' }], leagues: [{ id: 'l', name: 'L' }] })
        .leagues
    ).toEqual([]);
  });
});

describe('pickActiveLeague', () => {
  const a = makeLeague({ id: 'a' });
  const b = makeLeague({ id: 'b' });
  const leagues: LeagueMembership[] = [a, b];

  it('prefers the stored league', () => {
    expect(pickActiveLeague(leagues, 'b')).toBe(b);
  });
  it('falls back to the fallback league, then the first', () => {
    expect(pickActiveLeague(leagues, 'gone', 'b')).toBe(b);
    expect(pickActiveLeague(leagues, 'gone', 'also-gone')).toBe(a);
    expect(pickActiveLeague(leagues, null)).toBe(a);
  });
  it('is null with no leagues', () => {
    expect(pickActiveLeague([], 'a')).toBeNull();
  });
});

describe('resolveMyTeamId', () => {
  const live = [{ id: 't1' }, { id: 't2' }];
  it('keeps a default team that is one of the live teams', () => {
    expect(resolveMyTeamId('t2', live)).toBe('t2');
  });
  it('reads a team that is no longer live (soft-deleted) as no default team', () => {
    expect(resolveMyTeamId('deleted', live)).toBeNull();
  });
  it('is null without a default team or without teams', () => {
    expect(resolveMyTeamId(null, live)).toBeNull();
    expect(resolveMyTeamId('t1', [])).toBeNull();
  });
});

describe('roles', () => {
  it('lists the roles highest first, ranked like private.league_role_rank', () => {
    expect(LEAGUE_ROLES).toEqual(['owner', 'scorer', 'viewer']);
    expect(LEAGUE_ROLES.map(leagueRoleRank)).toEqual([3, 2, 1]);
  });
});

describe('activeLeagueStorageKey', () => {
  it('is per user', () => {
    expect(activeLeagueStorageKey('u1')).not.toBe(activeLeagueStorageKey('u2'));
  });
});
