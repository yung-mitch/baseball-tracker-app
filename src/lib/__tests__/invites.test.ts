import {
  canRevokeInvite,
  canRevokeOrgInvite,
  DEFAULT_EXPIRY_DAYS,
  expiryChoices,
  expiryInterval,
  INVITE_EXPIRY_DAYS,
  inviteErrorMessage,
  inviteExpiryText,
  inviteLimits,
  inviteScopeChoices,
  inviteScopeLabel,
  inviteShareMessage,
  inviteStatus,
  inviteUsesText,
  issuableOrgRoles,
  issuableRoles,
  parseMaxUses,
  teamsWithViewerInvitesOff,
  type InviteRow,
  type InviteTeam,
} from '@/lib/invites';
import type { LeagueMembership, OrganizationMembership } from '@/lib/memberships';
import { makeLeague } from '@/test/personas';
import { computePermissions } from '@/lib/permissions';
import type { Caller } from '@/lib/members';

// permissions.ts imports the league context, and through it the Supabase client.
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const NOW = new Date('2026-10-23T12:00:00Z');

const invite = (overrides: Partial<InviteRow> = {}): InviteRow => ({
  id: 'i1',
  league_id: 'L',
  organization_id: null,
  code: 'ABCD2345',
  role: 'viewer',
  team_id: null,
  team_name: null,
  created_by: 'someone',
  created_by_name: 'Someone',
  expires_at: '2026-10-30T12:00:00Z',
  max_uses: 5,
  use_count: 0,
  revoked_at: null,
  created_at: '2026-10-20T12:00:00Z',
  ...overrides,
});

describe('inviteStatus', () => {
  it('is active while unrevoked, unexpired and not used up', () => {
    expect(inviteStatus(invite(), NOW)).toBe('active');
    expect(inviteStatus(invite({ use_count: 4 }), NOW)).toBe('active');
  });

  it('is used up at max uses', () => {
    expect(inviteStatus(invite({ use_count: 5 }), NOW)).toBe('used up');
  });

  it('is expired at or after expires_at', () => {
    expect(inviteStatus(invite({ expires_at: '2026-10-23T12:00:00Z' }), NOW)).toBe('expired');
  });

  it('puts revoked before expired before used up', () => {
    const all = { revoked_at: '2026-10-21T00:00:00Z', expires_at: '2026-10-22T00:00:00Z', use_count: 5 };
    expect(inviteStatus(invite(all), NOW)).toBe('revoked');
    expect(inviteStatus(invite({ ...all, revoked_at: null }), NOW)).toBe('expired');
  });
});

describe('expiry', () => {
  it('offers 1, 7, 14, 30 and 90 days, default 14', () => {
    expect(INVITE_EXPIRY_DAYS).toEqual([1, 7, 14, 30, 90]);
    expect(DEFAULT_EXPIRY_DAYS).toBe(14);
  });

  it('formats a Postgres interval', () => {
    expect(expiryInterval(7)).toBe('7 days');
    expect(expiryInterval(1)).toBe('1 days');
  });
});

describe('parseMaxUses', () => {
  it('accepts whole numbers from 1 to 500', () => {
    expect(parseMaxUses(' 1 ')).toEqual({ value: 1 });
    expect(parseMaxUses('500')).toEqual({ value: 500 });
  });

  it('rejects anything else', () => {
    for (const text of ['', '0', '501', '2.5', 'abc', '-3']) {
      expect(parseMaxUses(text)).toEqual({ error: 'Max uses must be a whole number from 1 to 500.' });
    }
  });
});

describe('inviteShareMessage', () => {
  it('names the league and code', () => {
    expect(inviteShareMessage('Sunday League', 'ABCD2345')).toBe(
      'Join Sunday League on MLLB with code ABCD2345'
    );
  });
});

describe('inviteScopeLabel', () => {
  it('is the team name or League', () => {
    expect(inviteScopeLabel(invite())).toBe('League');
    expect(inviteScopeLabel(invite({ team_id: 't1', team_name: 'Tigers' }))).toBe('Tigers');
    expect(inviteScopeLabel(invite({ team_id: 't1', team_name: null }))).toBe('Team');
  });

  it('says Organization for an organization invite', () => {
    expect(inviteScopeLabel(invite({ league_id: null, organization_id: 'O' }))).toBe('Organization');
  });
});

const membership = (
  role: LeagueMembership['role'],
  teams: LeagueMembership['teams'] = []
): LeagueMembership => makeLeague({ id: 'L', name: 'League', role, teams });

const teams = [
  { id: 't1', name: 'Tigers' },
  { id: 't2', name: 'Bears' },
];

describe('inviteScopeChoices and issuableRoles', () => {
  it('lets a commissioner invite anything anywhere', () => {
    const perms = computePermissions(membership('commissioner'), null, false);
    const scopes = inviteScopeChoices(perms, teams);
    expect(scopes).toEqual([
      { kind: 'league', label: 'League' },
      { kind: 'team', teamId: 't1', label: 'Tigers', tier: 'staff' },
      { kind: 'team', teamId: 't2', label: 'Bears', tier: 'staff' },
    ]);
    expect(issuableRoles(perms, scopes[0])).toEqual(['commissioner', 'league_admin', 'viewer']);
    expect(issuableRoles(perms, scopes[1])).toEqual(['manager', 'team_admin', 'viewer']);
  });

  it('keeps the commissioner role from a league admin', () => {
    const perms = computePermissions(membership('league_admin'), null, false);
    expect(issuableRoles(perms, { kind: 'league', label: 'League' })).toEqual(['league_admin', 'viewer']);
  });

  it('gives a manager only their own team, without the manager role', () => {
    const perms = computePermissions(
      membership(null, [{ id: 't1', name: 'Tigers', role: 'manager' }]),
      null,
      false
    );
    const scopes = inviteScopeChoices(perms, teams);
    expect(scopes).toEqual([{ kind: 'team', teamId: 't1', label: 'Tigers', tier: 'staff' }]);
    expect(issuableRoles(perms, scopes[0])).toEqual(['team_admin', 'viewer']);
  });

  it('gives a viewer nothing', () => {
    const perms = computePermissions(membership('viewer'), null, false);
    expect(inviteScopeChoices(perms, teams)).toEqual([]);
  });
});

// The invite ladder (D-75, G6) for the team viewer tiers, and the organization scope.
describe('the viewer tiers of the ladder', () => {
  const asTeamRole = (role: 'team_admin' | 'viewer') =>
    computePermissions(membership(null, [{ id: 't1', name: 'Tigers', role }]), null, false);
  const tigers = (over: Partial<InviteTeam> = {}): InviteTeam[] => [
    { id: 't1', name: 'Tigers', viewerInvitesEnabled: true, ...over },
    { id: 't2', name: 'Bears', viewerInvitesEnabled: true },
  ];

  it('offers a team admin only team viewer invites, on their own team', () => {
    const perms = asTeamRole('team_admin');
    const scopes = inviteScopeChoices(perms, tigers({ callerRole: 'team_admin' }));
    expect(scopes).toEqual([{ kind: 'team', teamId: 't1', label: 'Tigers', tier: 'team_admin' }]);
    expect(issuableRoles(perms, scopes[0])).toEqual(['viewer']);
  });

  it('offers a team viewer only team viewer invites, on their own team', () => {
    const perms = asTeamRole('viewer');
    const scopes = inviteScopeChoices(perms, tigers({ callerRole: 'viewer' }));
    expect(scopes).toEqual([{ kind: 'team', teamId: 't1', label: 'Tigers', tier: 'team_viewer' }]);
    expect(issuableRoles(perms, scopes[0])).toEqual(['viewer']);
  });

  it.each(['team_admin', 'viewer'] as const)(
    'hides a %s scope while the switch is off, or not yet known',
    (role) => {
      const perms = asTeamRole(role);
      expect(
        inviteScopeChoices(perms, tigers({ callerRole: role, viewerInvitesEnabled: false }))
      ).toEqual([]);
      expect(
        inviteScopeChoices(perms, tigers({ callerRole: role, viewerInvitesEnabled: undefined }))
      ).toEqual([]);
    }
  );

  it('reports only the known-off teams, for the explanation', () => {
    const perms = asTeamRole('team_admin');
    expect(
      teamsWithViewerInvitesOff(perms, tigers({ callerRole: 'team_admin', viewerInvitesEnabled: false }))
    ).toEqual([expect.objectContaining({ id: 't1' })]);
    expect(
      teamsWithViewerInvitesOff(perms, tigers({ callerRole: 'team_admin', viewerInvitesEnabled: undefined }))
    ).toEqual([]);
    // A manager is staff on the team, whatever the switch says.
    const manager = computePermissions(
      membership(null, [{ id: 't1', name: 'Tigers', role: 'manager' }]),
      null,
      false
    );
    expect(
      teamsWithViewerInvitesOff(manager, tigers({ callerRole: 'manager', viewerInvitesEnabled: false }))
    ).toEqual([]);
    expect(
      inviteScopeChoices(manager, tigers({ callerRole: 'manager', viewerInvitesEnabled: false }))
    ).toEqual([{ kind: 'team', teamId: 't1', label: 'Tigers', tier: 'staff' }]);
  });

  it('keeps league staff free of the switch on every team', () => {
    const perms = computePermissions(membership('league_admin'), null, false);
    const scopes = inviteScopeChoices(perms, [{ id: 't1', name: 'Tigers', viewerInvitesEnabled: false }]);
    expect(scopes.map((s) => s.kind)).toEqual(['league', 'team']);
  });

  it('explains the caps per tier', () => {
    expect(inviteLimits(null)).toEqual({ maxUses: 500, maxDays: 90, note: null });
    expect(inviteLimits({ kind: 'league', label: 'League' }).note).toBeNull();
    expect(inviteLimits({ kind: 'team', teamId: 't1', label: 'T', tier: 'staff' }).note).toBeNull();
    const admin = inviteLimits({ kind: 'team', teamId: 't1', label: 'T', tier: 'team_admin' });
    expect(admin).toMatchObject({ maxUses: 10, maxDays: 14 });
    expect(admin.note).toContain('up to 10 times');
    expect(admin.note).toContain('14 days');
    expect(admin.note).toContain('at most 20 open invites');
    const viewer = inviteLimits({ kind: 'team', teamId: 't1', label: 'T', tier: 'team_viewer' });
    expect(viewer).toMatchObject({ maxUses: 1, maxDays: 14 });
    expect(viewer.note).toContain('works once');
  });

  it('narrows the expiry choices and the max uses to a cap', () => {
    expect(expiryChoices(14)).toEqual([1, 7, 14]);
    expect(expiryChoices(90)).toEqual([1, 7, 14, 30, 90]);
    expect(parseMaxUses('10', 10)).toEqual({ value: 10 });
    expect(parseMaxUses('11', 10)).toEqual({ error: 'Max uses must be a whole number from 1 to 10.' });
  });
});

describe('organization invites (G9)', () => {
  const org = (role: OrganizationMembership['role']): OrganizationMembership => ({
    id: 'O',
    name: 'Org',
    role,
  });

  it.each([
    ['owner', ['owner', 'admin', 'viewer']],
    ['admin', ['admin', 'viewer']],
    ['viewer', []],
    [null, []],
  ] as const)('offers an organization %s the roles %j', (role, expected) => {
    expect(issuableOrgRoles(computePermissions(null, org(role), false))).toEqual(expected);
    // The same through a league: nothing about the league changes the organization ladder.
    expect(issuableOrgRoles(computePermissions(membership('commissioner'), org(role), false))).toEqual(
      expected
    );
  });

  it('offers a super admin every role in an organization that exists', () => {
    expect(issuableOrgRoles(computePermissions(null, org(null), true))).toEqual(['owner', 'admin', 'viewer']);
    expect(issuableOrgRoles(computePermissions(null, null, true))).toEqual([]);
  });

  it('lets the creator, owners and admins revoke an organization invite', () => {
    const perms = (role: OrganizationMembership['role']) => computePermissions(null, org(role), false);
    expect(canRevokeOrgInvite(perms('owner'), 'me', invite({ created_by: 'x' }))).toBe(true);
    expect(canRevokeOrgInvite(perms('admin'), 'me', invite({ created_by: 'x' }))).toBe(true);
    expect(canRevokeOrgInvite(perms('viewer'), 'me', invite({ created_by: 'x' }))).toBe(false);
    expect(canRevokeOrgInvite(perms('viewer'), 'me', invite({ created_by: 'me' }))).toBe(true);
  });
});

describe('inviteErrorMessage', () => {
  it('explains a switched-off team in plain words (55000)', () => {
    expect(
      inviteErrorMessage({ code: '55000', message: 'viewer invites are turned off for this team' }, 'fallback')
    ).toBe('Viewer invites are turned off for this team.');
  });

  it('explains the caps and the open-invite limit (22023)', () => {
    expect(
      inviteErrorMessage({ code: '22023', message: 'you may have at most 20 open invites' }, 'fallback')
    ).toBe('You can have at most 20 open invites. Revoke one you no longer need first.');
    for (const message of [
      "a team viewer's invite must be single use",
      "a team admin's viewer invite may have at most 10 uses",
      'a viewer-issued invite may last at most 14 days',
    ]) {
      expect(inviteErrorMessage({ code: '22023', message }, 'fallback')).toBe(
        'That is more than your role allows for an invite. Use fewer uses or a shorter time.'
      );
    }
  });

  it('falls back to the admin messages, never showing raw text', () => {
    expect(inviteErrorMessage({ code: '42501', message: 'raw' }, 'fallback')).toBe(
      "You don't have permission to do that."
    );
    expect(inviteErrorMessage({ code: '22023', message: 'raw other' }, 'fallback')).toBe('fallback');
    expect(inviteErrorMessage(new Error('offline'), 'fallback')).toBe('fallback');
  });
});

describe('canRevokeInvite', () => {
  const caller = (
    role: LeagueMembership['role'],
    teamsOf: LeagueMembership['teams'] = []
  ): Caller => ({ userId: 'me', isSuperAdmin: false, league: membership(role, teamsOf) });

  it('allows the creator', () => {
    expect(canRevokeInvite(caller('viewer'), invite({ created_by: 'me' }))).toBe(true);
  });

  it('allows league staff and super admins', () => {
    expect(canRevokeInvite(caller('league_admin'), invite())).toBe(true);
    expect(canRevokeInvite({ ...caller(null), isSuperAdmin: true }, invite())).toBe(true);
  });

  it("allows the team's manager for that team's invites only", () => {
    const manager = caller(null, [{ id: 't1', name: 'Tigers', role: 'manager' }]);
    expect(canRevokeInvite(manager, invite({ team_id: 't1' }))).toBe(true);
    expect(canRevokeInvite(manager, invite({ team_id: 't2' }))).toBe(false);
    expect(canRevokeInvite(manager, invite())).toBe(false);
  });
});

describe('inviteExpiryText', () => {
  it('counts whole days left', () => {
    expect(inviteExpiryText(invite({ expires_at: '2026-10-30T12:00:00Z' }), NOW)).toBe('Expires in 7 days');
    expect(inviteExpiryText(invite({ expires_at: '2026-10-24T18:00:00Z' }), NOW)).toBe('Expires in 1 day');
    expect(inviteExpiryText(invite({ expires_at: '2026-10-23T13:00:00Z' }), NOW)).toBe(
      'Expires in under a day'
    );
    expect(inviteExpiryText(invite({ expires_at: '2026-10-23T12:00:00Z' }), NOW)).toBe('Expired');
  });
});

describe('inviteUsesText', () => {
  it('reads as uses out of max', () => {
    expect(inviteUsesText(invite({ use_count: 2, max_uses: 5 }))).toBe('2 of 5 uses');
    expect(inviteUsesText(invite({ use_count: 0, max_uses: 1 }))).toBe('0 of 1 use');
  });
});
