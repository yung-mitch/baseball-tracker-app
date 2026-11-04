import { FriendlyError } from '@/lib/friendly-error';
import {
  adminErrorMessage,
  leagueSettingsErrorMessage,
  membershipRoleSummary,
  NOT_ALLOWED_MESSAGE,
  NOT_FOUND_MESSAGE,
  ORIGINAL_OWNER_MESSAGE,
  roleLabel,
  settingsSections,
  validateDisplayName,
} from '@/lib/league-settings';
import { computePermissions } from '@/lib/permissions';
import { PERSONAS, makeLeague } from '@/test/personas';

// permissions.ts imports the league context, and through it the Supabase client.
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const persona = (name: keyof typeof PERSONAS) =>
  makeLeague({
    id: 'L',
    role: PERSONAS[name].role,
    isOriginalOwner: PERSONAS[name].isOriginalOwner,
  });

describe('roleLabel', () => {
  it('reads like English', () => {
    expect(roleLabel('owner')).toBe('Owner');
    expect(roleLabel('scorer')).toBe('Scorer');
    expect(roleLabel('viewer')).toBe('Viewer');
  });

  it('shows an unknown role as it is', () => {
    expect(roleLabel('commissioner')).toBe('commissioner');
  });
});

describe('membershipRoleSummary', () => {
  it('names the role, and the original owner first', () => {
    expect(membershipRoleSummary(persona('originalOwner'), false)).toBe('Original owner');
    expect(membershipRoleSummary(persona('owner'), false)).toBe('Owner');
    expect(membershipRoleSummary(persona('scorer'), false)).toBe('Scorer');
    expect(membershipRoleSummary(persona('viewer'), false)).toBe('Viewer');
  });

  it('says Super admin when there is no role', () => {
    expect(membershipRoleSummary(persona('superAdmin'), true)).toBe('Super admin');
    expect(membershipRoleSummary(persona('superAdmin'), false)).toBe('Member');
  });
});

describe('settingsSections', () => {
  const sections = (name: keyof typeof PERSONAS) =>
    settingsSections(computePermissions(persona(name), PERSONAS[name].isSuperAdmin));

  // Every page is open to every member; owners edit, the rest read.
  it.each(['originalOwner', 'owner', 'scorer', 'viewer', 'superAdmin'] as const)(
    'shows every section to %s, Invites included (everyone may invite at their level)',
    (name) => {
      expect(sections(name)).toEqual({
        league: true,
        seasons: true,
        rules: true,
        members: true,
        invites: true,
      });
    }
  );

  it('hides Invites when the role can issue nothing', () => {
    expect(settingsSections({ issuableRoles: [] })).toMatchObject({ invites: false });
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
    // The original-owner guard (message pinned in 41_simple_roles_test.sql).
    expect(
      adminErrorMessage(
        {
          code: '55000',
          message: "original owner: the league's creator cannot be demoted, removed or leave",
        },
        'fb'
      )
    ).toBe(ORIGINAL_OWNER_MESSAGE);
    // Any other wrong-state error is not an original-owner refusal.
    expect(adminErrorMessage({ code: '55000', message: 'x' }, 'fb')).toBe('fb');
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
