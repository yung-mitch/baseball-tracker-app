import {
  activeLeagueStorageKey,
  parseMemberships,
  pickActiveLeague,
  type LeagueMembership,
} from '@/lib/memberships';

const league = (id: string, name = id): LeagueMembership => ({
  id,
  name,
  role: 'viewer',
  teams: [],
});

describe('parseMemberships', () => {
  it('maps the my_memberships payload', () => {
    expect(
      parseMemberships({
        is_super_admin: false,
        leagues: [
          {
            id: 'l1',
            name: 'Alpha',
            role: 'commissioner',
            teams: [{ id: 't1', name: 'Tigers', role: 'manager' }],
          },
          { id: 'l2', name: 'Beta', role: null, teams: [{ id: 't2', name: 'Owls', role: 'viewer' }] },
        ],
      })
    ).toEqual({
      isSuperAdmin: false,
      leagues: [
        {
          id: 'l1',
          name: 'Alpha',
          role: 'commissioner',
          teams: [{ id: 't1', name: 'Tigers', role: 'manager' }],
        },
        { id: 'l2', name: 'Beta', role: null, teams: [{ id: 't2', name: 'Owls', role: 'viewer' }] },
      ],
    });
  });

  it('reads the super admin flag', () => {
    expect(parseMemberships({ is_super_admin: true, leagues: [] })).toEqual({
      isSuperAdmin: true,
      leagues: [],
    });
  });

  it('treats a missing role or teams list as none', () => {
    expect(parseMemberships({ leagues: [{ id: 'l1', name: 'A' }] })).toEqual({
      isSuperAdmin: false,
      leagues: [{ id: 'l1', name: 'A', role: null, teams: [] }],
    });
  });

  it('treats an empty or malformed payload as no memberships', () => {
    expect(parseMemberships(null)).toEqual({ isSuperAdmin: false, leagues: [] });
    expect(parseMemberships('nope')).toEqual({ isSuperAdmin: false, leagues: [] });
    expect(parseMemberships({ leagues: 'nope' })).toEqual({ isSuperAdmin: false, leagues: [] });
  });
});

describe('pickActiveLeague', () => {
  const leagues = [league('l1'), league('l2')];

  it('returns the stored league when the user is still in it', () => {
    expect(pickActiveLeague(leagues, 'l2')?.id).toBe('l2');
  });

  it('falls back to the first league when the stored one is gone', () => {
    expect(pickActiveLeague(leagues, 'gone')?.id).toBe('l1');
  });

  it('falls back to the first league when nothing is stored', () => {
    expect(pickActiveLeague(leagues, null)?.id).toBe('l1');
  });

  it('returns null when the user has no leagues', () => {
    expect(pickActiveLeague([], 'l1')).toBeNull();
  });

  it('keeps the fallback league while the stored one is not in the list yet', () => {
    expect(pickActiveLeague(leagues, 'new', 'l2')?.id).toBe('l2');
  });

  it('prefers the stored league over the fallback', () => {
    expect(pickActiveLeague(leagues, 'l1', 'l2')?.id).toBe('l1');
  });

  it('falls back to the first league when neither is in the list', () => {
    expect(pickActiveLeague(leagues, 'new', 'gone')?.id).toBe('l1');
  });
});

describe('activeLeagueStorageKey', () => {
  it('is namespaced per user', () => {
    expect(activeLeagueStorageKey('user-1')).toBe('mllb.activeLeague.user-1');
  });
});
