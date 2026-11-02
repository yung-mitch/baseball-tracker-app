import {
  activeOrganizationStorageKey,
  lastLeagueStorageKey,
  parseMemberships,
  pickActiveLeague,
  pickActiveOrganization,
  type LeagueMembership,
  type OrganizationMembership,
} from '@/lib/memberships';
import { makeLeague } from '@/test/personas';

const league = (id: string, organizationId = 'o1'): LeagueMembership =>
  makeLeague({ id, name: id, organizationId, role: 'viewer' });

const org = (id: string, role: OrganizationMembership['role'] = null): OrganizationMembership => ({
  id,
  name: id,
  role,
});

/** A raw league as my_memberships returns it. */
const raw = (over: Record<string, unknown> = {}) => ({
  id: 'l1',
  name: 'Alpha',
  organization_id: 'o1',
  role: null,
  effective_role: null,
  role_source: null,
  teams: [],
  ...over,
});

describe('parseMemberships', () => {
  it('maps the my_memberships payload: organizations, effective role and role source', () => {
    expect(
      parseMemberships({
        is_super_admin: false,
        organizations: [
          { id: 'o1', name: 'Ogdenville', role: 'owner' },
          { id: 'o2', name: 'Springfield', role: null },
        ],
        leagues: [
          raw({ id: 'l1', role: null, effective_role: 'commissioner', role_source: 'organization' }),
          raw({
            id: 'l2',
            name: 'Minors',
            organization_id: 'o2',
            role: 'commissioner',
            effective_role: 'commissioner',
            role_source: 'direct',
            teams: [{ id: 't1', name: 'Tigers', role: 'manager' }],
          }),
        ],
      })
    ).toEqual({
      isSuperAdmin: false,
      organizations: [
        { id: 'o1', name: 'Ogdenville', role: 'owner' },
        { id: 'o2', name: 'Springfield', role: null },
      ],
      leagues: [
        {
          id: 'l1',
          name: 'Alpha',
          organizationId: 'o1',
          role: null,
          effectiveRole: 'commissioner',
          roleSource: 'organization',
          teams: [],
        },
        {
          id: 'l2',
          name: 'Minors',
          organizationId: 'o2',
          role: 'commissioner',
          effectiveRole: 'commissioner',
          roleSource: 'direct',
          teams: [{ id: 't1', name: 'Tigers', role: 'manager' }],
        },
      ],
    });
  });

  it('reads the super admin flag', () => {
    expect(parseMemberships({ is_super_admin: true })).toEqual({
      isSuperAdmin: true,
      organizations: [],
      leagues: [],
    });
  });

  it('treats a missing role, effective role, source or teams list as none', () => {
    expect(
      parseMemberships({ leagues: [{ id: 'l1', name: 'A', organization_id: 'o1' }] }).leagues
    ).toEqual([
      {
        id: 'l1',
        name: 'A',
        organizationId: 'o1',
        role: null,
        effectiveRole: null,
        roleSource: null,
        teams: [],
      },
    ]);
  });

  it('never guesses an effective role from the direct one', () => {
    const [l] = parseMemberships({ leagues: [raw({ role: 'commissioner' })] }).leagues;
    expect(l.role).toBe('commissioner');
    expect(l.effectiveRole).toBeNull();
    expect(l.roleSource).toBeNull();
  });

  it('reads an unknown role source as none, and drops a source with no effective role', () => {
    const leagues = parseMemberships({
      leagues: [
        raw({ id: 'a', effective_role: 'viewer', role_source: 'team' }),
        raw({ id: 'b', effective_role: null, role_source: 'direct' }),
      ],
    }).leagues;
    expect(leagues.map((l) => l.roleSource)).toEqual([null, null]);
  });

  it('drops organizations without a string id or name, and reads an unknown role as none', () => {
    expect(
      parseMemberships({
        organizations: [
          { name: 'no id' },
          { id: 5, name: 'numeric' },
          { id: 'o1' },
          null,
          'nope',
          { id: 'o2', name: 'Two', role: 'commissioner' },
          { id: 'o3', name: 'Three', role: 'admin' },
        ],
      }).organizations
    ).toEqual([
      { id: 'o2', name: 'Two', role: null },
      { id: 'o3', name: 'Three', role: 'admin' },
    ]);
  });

  it('drops leagues without a string id, name or organization id, and teams without id or name', () => {
    expect(
      parseMemberships({
        leagues: [
          { name: 'no id', organization_id: 'o1' },
          { id: 5, name: 'numeric id', organization_id: 'o1' },
          { id: 'l1', organization_id: 'o1' },
          { id: 'l0', name: 'no org' },
          null,
          'nope',
          raw({
            id: 'l2',
            name: 'Beta',
            role: 'viewer',
            effective_role: 'viewer',
            role_source: 'direct',
            teams: [
              { id: 't1', name: 'Tigers', role: 'manager' },
              { id: 't2', role: 'manager' },
              { name: 'No id', role: 'manager' },
              { id: 7, name: 'Numeric', role: 'manager' },
              null,
            ],
          }),
        ],
      }).leagues
    ).toEqual([
      expect.objectContaining({
        id: 'l2',
        teams: [{ id: 't1', name: 'Tigers', role: 'manager' }],
      }),
    ]);
  });

  it('reads an unknown league role as none and drops a team with an unknown role', () => {
    const [l] = parseMemberships({
      leagues: [
        raw({
          role: 'owner',
          effective_role: 'owner',
          teams: [
            { id: 't1', name: 'Tigers', role: 'coach' },
            { id: 't2', name: 'Owls', role: 'team_admin' },
            { id: 't3', name: 'Bears' },
          ],
        }),
      ],
    }).leagues;
    expect(l.role).toBeNull();
    expect(l.effectiveRole).toBeNull();
    expect(l.teams).toEqual([{ id: 't2', name: 'Owls', role: 'team_admin' }]);
  });

  it('treats an empty or malformed payload as no memberships', () => {
    const none = { isSuperAdmin: false, organizations: [], leagues: [] };
    expect(parseMemberships(null)).toEqual(none);
    expect(parseMemberships('nope')).toEqual(none);
    expect(parseMemberships({ leagues: 'nope', organizations: 'nope' })).toEqual(none);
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

describe('pickActiveOrganization', () => {
  const orgs = [org('o1'), org('o2'), org('o3')];
  const leagues = [league('l2', 'o2'), league('l3', 'o3')];

  it('returns the stored organization when the user still has it, even an empty one', () => {
    expect(pickActiveOrganization(orgs, leagues, 'o1')?.id).toBe('o1');
    expect(pickActiveOrganization(orgs, leagues, 'o3')?.id).toBe('o3');
  });

  it('keeps the fallback while the stored organization is not in the list yet', () => {
    expect(pickActiveOrganization(orgs, leagues, 'new', 'o3')?.id).toBe('o3');
  });

  it('falls back to the first organization with a reachable league', () => {
    expect(pickActiveOrganization(orgs, leagues, 'gone')?.id).toBe('o2');
    expect(pickActiveOrganization(orgs, leagues, null)?.id).toBe('o2');
  });

  it('falls back to the first organization when none has a league', () => {
    expect(pickActiveOrganization(orgs, [], null)?.id).toBe('o1');
  });

  it('returns null with no organizations', () => {
    expect(pickActiveOrganization([], [], 'o1')).toBeNull();
  });
});

describe('storage keys', () => {
  it('are namespaced per user, and the last league per organization', () => {
    expect(activeOrganizationStorageKey('user-1')).toBe('mllb.activeOrganization.user-1');
    expect(lastLeagueStorageKey('user-1', 'o1')).toBe('mllb.lastLeague.user-1.o1');
    expect(lastLeagueStorageKey('user-1', 'o2')).not.toBe(lastLeagueStorageKey('user-1', 'o1'));
  });
});
