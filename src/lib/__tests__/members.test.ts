import type { LeagueMember, LeagueRole } from '@/lib/memberships';
import { PERSONAS, makeLeague } from '@/test/personas';
import { groupMembers, leagueRowActions, memberName, sortRoles, type Caller } from '@/lib/members';

const member = (
  id: string,
  role: LeagueRole,
  over: Partial<LeagueMember> = {}
): LeagueMember => ({
  user_id: id,
  display_name: id,
  email: null,
  role,
  my_team_id: null,
  is_original_owner: false,
  ...over,
});

const caller = (persona: keyof typeof PERSONAS, userId = 'me'): Caller => ({
  userId,
  isSuperAdmin: PERSONAS[persona].isSuperAdmin,
  league: makeLeague({
    id: 'L',
    role: PERSONAS[persona].role,
    isOriginalOwner: PERSONAS[persona].isOriginalOwner,
  }),
});

describe('memberName', () => {
  it('falls back from display name to email to a placeholder', () => {
    expect(memberName(member('a', 'viewer', { display_name: 'Ann' }))).toBe('Ann');
    expect(memberName(member('a', 'viewer', { display_name: null, email: 'a@x.io' }))).toBe('a@x.io');
    expect(memberName(member('a', 'viewer', { display_name: null }))).toBe('Unnamed member');
  });
});

describe('sortRoles', () => {
  it('orders owner, scorer, viewer', () => {
    expect(sortRoles(['viewer', 'owner', 'scorer'])).toEqual(['owner', 'scorer', 'viewer']);
  });
});

describe('groupMembers', () => {
  it('splits members by role, keeping the server order', () => {
    const rows = [
      member('v1', 'viewer'),
      member('o1', 'owner', { is_original_owner: true }),
      member('s1', 'scorer'),
      member('o2', 'owner'),
      member('v2', 'viewer'),
    ];
    const groups = groupMembers(rows);
    expect(groups.owners.map((m) => m.user_id)).toEqual(['o1', 'o2']);
    expect(groups.scorers.map((m) => m.user_id)).toEqual(['s1']);
    expect(groups.viewers.map((m) => m.user_id)).toEqual(['v1', 'v2']);
  });

  it('is empty for no members', () => {
    expect(groupMembers([])).toEqual({ owners: [], scorers: [], viewers: [] });
  });
});

describe('leagueRowActions', () => {
  const scorerRow = member('s', 'scorer');
  const ownerRow = member('o', 'owner');
  const originalRow = member('orig', 'owner', { is_original_owner: true });

  it.each(['originalOwner', 'owner', 'superAdmin'] as const)(
    '%s changes any role to any other and removes anyone',
    (persona) => {
      const c = caller(persona);
      expect(leagueRowActions(c, scorerRow)).toEqual({ roles: ['owner', 'viewer'], canRemove: true });
      expect(leagueRowActions(c, ownerRow)).toEqual({ roles: ['scorer', 'viewer'], canRemove: true });
      expect(leagueRowActions(c, member('v', 'viewer'))).toEqual({
        roles: ['owner', 'scorer'],
        canRemove: true,
      });
    }
  );

  it.each(['originalOwner', 'owner', 'superAdmin', 'scorer', 'viewer'] as const)(
    'nobody, %s included, can demote or remove the original owner',
    (persona) => {
      expect(leagueRowActions(caller(persona, 'orig'), originalRow)).toEqual({
        roles: [],
        canRemove: false,
      });
      expect(leagueRowActions(caller(persona), originalRow)).toEqual({ roles: [], canRemove: false });
    }
  );

  it.each(['scorer', 'viewer'] as const)('%s changes no role but may remove themselves', (persona) => {
    const c = caller(persona);
    expect(leagueRowActions(c, scorerRow)).toEqual({ roles: [], canRemove: false });
    expect(leagueRowActions(c, member('me', persona))).toEqual({ roles: [], canRemove: true });
  });

  it('lets another owner leave and be demoted', () => {
    const c = caller('owner', 'o2');
    expect(leagueRowActions(c, member('o2', 'owner'))).toEqual({
      roles: ['scorer', 'viewer'],
      canRemove: true,
    });
  });
});
