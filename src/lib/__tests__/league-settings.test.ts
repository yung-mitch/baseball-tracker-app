import { FriendlyError } from '@/lib/friendly-error';
import {
  adminErrorMessage,
  LAST_OWNER_MESSAGE,
  leagueSettingsErrorMessage,
  membershipRoleSummary,
  normalizeAccountForm,
  NOT_ALLOWED_MESSAGE,
  NOT_FOUND_MESSAGE,
  roleLabel,
  settingsSections,
  validateDisplayName,
  VIEWER_INVITES_OFF_MESSAGE,
} from '@/lib/league-settings';
import type { LeagueMembership } from '@/lib/memberships';
import { makeLeague } from '@/test/personas';
import { computePermissions } from '@/lib/permissions';

// permissions.ts imports the league context, and through it the Supabase client.
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const membership = (
  role: LeagueMembership['role'],
  teams: LeagueMembership['teams'] = []
): LeagueMembership => makeLeague({ id: 'L', name: 'League', role, teams });

describe('roleLabel', () => {
  it('reads like English', () => {
    expect(roleLabel('commissioner')).toBe('Commissioner');
    expect(roleLabel('league_admin')).toBe('League admin');
    expect(roleLabel('manager')).toBe('Manager');
    expect(roleLabel('team_admin')).toBe('Team admin');
    expect(roleLabel('viewer')).toBe('Viewer');
  });

  it('shows an unknown role as it is', () => {
    expect(roleLabel('owner')).toBe('owner');
  });
});

describe('membershipRoleSummary', () => {
  it('shows the league role, then team roles', () => {
    expect(membershipRoleSummary(membership('commissioner'), false)).toBe('Commissioner');
    expect(
      membershipRoleSummary(
        membership('viewer', [{ id: 't1', name: 'Tigers', role: 'manager' }]),
        false
      )
    ).toBe('Viewer · Manager, Tigers');
    expect(
      membershipRoleSummary(
        membership(null, [
          { id: 't1', name: 'Tigers', role: 'manager' },
          { id: 't2', name: 'Bears', role: 'viewer' },
        ]),
        false
      )
    ).toBe('Manager, Tigers · Viewer, Bears');
  });

  it('says Super admin when there is no role', () => {
    expect(membershipRoleSummary(membership(null), true)).toBe('Super admin');
    expect(membershipRoleSummary(membership(null), false)).toBe('Member');
  });
});

describe('settingsSections', () => {
  const sections = (league: LeagueMembership, superAdmin = false) =>
    settingsSections(computePermissions(league, null, superAdmin), league);
  // League settings, Seasons and Rules are open to every member (read-only below staff).
  const everyone = { league: true, seasons: true, rules: true };

  it('gives a commissioner and a super admin everything', () => {
    expect(sections(membership('commissioner'))).toEqual({ ...everyone, members: true, invites: true });
    expect(sections(membership(null), true)).toEqual({ ...everyone, members: true, invites: true });
  });

  it('gives a league admin members and invites', () => {
    expect(sections(membership('league_admin'))).toEqual({ ...everyone, members: true, invites: true });
  });

  it('gives a team manager members and invites (their team)', () => {
    expect(sections(membership(null, [{ id: 't1', name: 'T', role: 'manager' }]))).toEqual({
      ...everyone,
      members: true,
      invites: true,
    });
  });

  it('gives team admins and viewers Invites (viewer invites to their team) but not Members', () => {
    const invitesOnly = { ...everyone, members: false, invites: true };
    expect(sections(membership(null, [{ id: 't1', name: 'T', role: 'team_admin' }]))).toEqual(invitesOnly);
    expect(sections(membership(null, [{ id: 't1', name: 'T', role: 'viewer' }]))).toEqual(invitesOnly);
  });

  it('gives league and organization viewers only the read-only pages', () => {
    const none = { ...everyone, members: false, invites: false };
    expect(sections(membership('viewer'))).toEqual(none);
    const viaOrg = makeLeague({ id: 'L', name: 'League', role: null, effectiveRole: 'viewer', roleSource: 'organization' });
    expect(settingsSections(computePermissions(viaOrg, { id: 'O', name: 'O', role: 'viewer' }, false), viaOrg)).toEqual(none);
  });
});

describe('leagueSettingsErrorMessage', () => {
  it('turns the database refusals of a league settings save into plain text', () => {
    expect(leagueSettingsErrorMessage({ code: '22023', message: 'unknown timezone: Asia/Kolkatta' })).toMatch(
      /^That timezone was not recognised/
    );
    expect(
      leagueSettingsErrorMessage({ code: '22023', message: 'league name must be 1 to 100 characters' })
    ).toBe('League names must be 1 to 100 characters.');
  });

  it("keeps the app's own checks and the shared settings wording", () => {
    // useUpdateLeague's own check: a FriendlyError with 22023.
    expect(
      leagueSettingsErrorMessage(Object.assign(new FriendlyError('Enter a league name.'), { code: '22023' }))
    ).toBe('Enter a league name.');
    expect(leagueSettingsErrorMessage({ code: '22023', message: 'some other server text' })).toBe(
      'Could not save the league.'
    );
    expect(leagueSettingsErrorMessage({ code: '42501', message: 'raw' })).toBe(NOT_ALLOWED_MESSAGE);
    expect(leagueSettingsErrorMessage(null)).toBe('Could not save the league.');
  });
});

describe('adminErrorMessage', () => {
  it('maps the RPC error codes', () => {
    // The organization RPCs' last-owner guard (message pinned in 37_org_rpcs_test.sql).
    expect(
      adminErrorMessage(
        { code: '55000', message: 'last owner: an organization must keep at least one owner' },
        'fb'
      )
    ).toBe(LAST_OWNER_MESSAGE);
    expect(LAST_OWNER_MESSAGE).toBe('An organization must keep at least one owner.');
    // Any other wrong-state error is not a last-owner refusal.
    expect(adminErrorMessage({ code: '55000', message: 'x' }, 'fb')).toBe('fb');
    // The invite switch (message pinned in 38_invite_ladder_test.sql).
    expect(
      adminErrorMessage({ code: '55000', message: 'viewer invites are turned off for this team' }, 'fb')
    ).toBe(VIEWER_INVITES_OFF_MESSAGE);
    expect(VIEWER_INVITES_OFF_MESSAGE).toBe('Viewer invites are turned off for this team.');
    expect(adminErrorMessage({ code: '42501', message: 'x' }, 'fb')).toBe(NOT_ALLOWED_MESSAGE);
    expect(adminErrorMessage({ code: 'P0002', message: 'x' }, 'fb')).toBe(NOT_FOUND_MESSAGE);
  });

  it('shows a FriendlyError as it is, with or without a code', () => {
    expect(adminErrorMessage(new FriendlyError('Enter a league name.'), 'fb')).toBe('Enter a league name.');
    expect(
      adminErrorMessage(Object.assign(new FriendlyError('Enter a league name.'), { code: '22023' }), 'fb')
    ).toBe('Enter a league name.');
  });

  it('never shows raw database or network text: everything else gets the fallback', () => {
    // postgrest-js reports a network failure as code '' with the fetch error's text.
    expect(adminErrorMessage({ code: '', message: 'TypeError: Network request failed' }, 'fb')).toBe('fb');
    expect(adminErrorMessage(new Error('TypeError: Network request failed'), 'fb')).toBe('fb');
    expect(adminErrorMessage({ code: '22023', message: 'bad' }, 'fb')).toBe('fb');
    expect(adminErrorMessage({ code: '23505', message: 'duplicate key value violates unique constraint' }, 'fb')).toBe(
      'fb'
    );
    expect(adminErrorMessage(null, 'fb')).toBe('fb');
    expect(adminErrorMessage(new FriendlyError(''), 'fb')).toBe('fb');
  });
});

describe('validateDisplayName', () => {
  it('needs 1 to 60 characters after trimming', () => {
    expect(validateDisplayName('  Ann ')).toBeNull();
    expect(validateDisplayName('x'.repeat(60))).toBeNull();
    expect(validateDisplayName('   ')).toBe('Enter a display name.');
    expect(validateDisplayName('x'.repeat(61))).toBe('Display names can be at most 60 characters.');
  });
});

describe('normalizeAccountForm', () => {
  it('trims and turns blanks into null', () => {
    expect(normalizeAccountForm({ contactName: ' Pat ', email: ' ', notes: '' })).toEqual({
      values: { billing_contact_name: 'Pat', billing_email: null, notes: null },
    });
  });

  it('keeps a valid email', () => {
    expect(
      normalizeAccountForm({ contactName: '', email: ' pat@club.org ', notes: ' paid in cash ' })
    ).toEqual({
      values: { billing_contact_name: null, billing_email: 'pat@club.org', notes: 'paid in cash' },
    });
  });

  it('rejects a malformed email', () => {
    expect(normalizeAccountForm({ contactName: '', email: 'pat@', notes: '' })).toEqual({
      error: 'Enter a valid billing email, or leave it blank.',
    });
  });
});
