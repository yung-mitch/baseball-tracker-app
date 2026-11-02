import { FriendlyError } from '@/lib/friendly-error';
import {
  DEFAULT_TIMEZONE,
  OTHER_TIMEZONE,
  TIMEZONE_CHOICES,
  createLeagueErrorMessage,
  createOrganizationErrorMessage,
  isKnownTimezone,
  normalizeInviteCode,
  parseRedeemResult,
  redeemErrorMessage,
  resolveTimezone,
  timezoneLabel,
  UNKNOWN_TIMEZONE_MESSAGE,
  validateLeagueName,
  validateLeagueSettings,
  validateOrganizationName,
  VIEWER_INVITES_OFF_REDEEM_MESSAGE,
} from '@/lib/league-onboarding';

describe('timezoneLabel', () => {
  it('finds the chip of a listed zone, and Other for any other zone', () => {
    expect(timezoneLabel('America/Chicago')).toBe('Central');
    expect(timezoneLabel('Europe/London')).toBe(OTHER_TIMEZONE);
  });
});

describe('isKnownTimezone', () => {
  it('accepts IANA zone names and refuses anything else', () => {
    expect(isKnownTimezone('America/Chicago')).toBe(true);
    expect(isKnownTimezone('Europe/London')).toBe(true);
    expect(isKnownTimezone('America/Chicgo')).toBe(false);
    expect(isKnownTimezone('')).toBe(false);
  });

  it('refuses case variants and offsets', () => {
    // Intl resolves all of these, but Postgres refuses them or (for "+05:00") reads the
    // offset with the opposite sign.
    expect(isKnownTimezone('america/chicago')).toBe(false);
    expect(isKnownTimezone('EUROPE/LONDON')).toBe(false);
    expect(isKnownTimezone('+05:00')).toBe(false);
    expect(isKnownTimezone('-0300')).toBe(false);
    expect(isKnownTimezone(' America/Chicago')).toBe(false);
  });

  it('accepts current IANA names that Intl reports under an older alias', () => {
    // Intl resolves these to Asia/Calcutta, Europe/Kiev, Asia/Saigon, America/Godthab and UTC;
    // pg_timezone_names has the names as written.
    for (const zone of ['Asia/Kolkata', 'Europe/Kyiv', 'Asia/Ho_Chi_Minh', 'America/Nuuk', 'Etc/UTC']) {
      expect(isKnownTimezone(zone)).toBe(true);
    }
  });
});

describe('validateLeagueSettings', () => {
  it('passes a valid name and zone', () => {
    expect(validateLeagueSettings({ name: ' Sunday League ', timezone: 'America/Denver' })).toBeNull();
    expect(validateLeagueSettings({ name: 'Mumbai League', timezone: 'Asia/Kolkata' })).toBeNull();
  });

  it('does not re-check a zone that has not changed', () => {
    // A legacy league whose saved zone the app would refuse can still be renamed.
    expect(
      validateLeagueSettings({ name: 'Renamed', timezone: 'Legacy/Zone' }, 'Legacy/Zone')
    ).toBeNull();
    expect(
      validateLeagueSettings({ name: 'Renamed', timezone: '+05:00' }, 'America/Chicago')
    ).toBe(UNKNOWN_TIMEZONE_MESSAGE);
    // The name is always checked.
    expect(validateLeagueSettings({ name: ' ', timezone: 'Legacy/Zone' }, 'Legacy/Zone')).toBe(
      'Enter a league name.'
    );
  });

  it('checks the name first, then the zone', () => {
    expect(validateLeagueSettings({ name: '  ', timezone: '+05:00' })).toBe('Enter a league name.');
    expect(validateLeagueSettings({ name: 'x'.repeat(101), timezone: 'America/Denver' })).toBe(
      'League names can be at most 100 characters.'
    );
    expect(validateLeagueSettings({ name: 'Sunday', timezone: '+05:00' })).toBe(UNKNOWN_TIMEZONE_MESSAGE);
    expect(validateLeagueSettings({ name: 'Sunday', timezone: 'europe/london' })).toBe(
      UNKNOWN_TIMEZONE_MESSAGE
    );
  });
});

describe('timezone choices', () => {
  it('defaults to America/New_York and lists US zones plus Other', () => {
    expect(DEFAULT_TIMEZONE).toBe('America/New_York');
    expect(TIMEZONE_CHOICES.map((c) => c.zone)).toEqual(
      expect.arrayContaining([
        'America/New_York',
        'America/Chicago',
        'America/Denver',
        'America/Phoenix',
        'America/Los_Angeles',
      ])
    );
    expect(TIMEZONE_CHOICES[0].zone).toBe(DEFAULT_TIMEZONE);
  });
});

describe('resolveTimezone', () => {
  it('returns the zone of a curated label', () => {
    expect(resolveTimezone('Central', '')).toBe('America/Chicago');
  });

  it('returns the trimmed free text for Other', () => {
    expect(resolveTimezone(OTHER_TIMEZONE, '  Europe/London ')).toBe('Europe/London');
  });

  it('returns null for Other with no text, or an unknown label', () => {
    expect(resolveTimezone(OTHER_TIMEZONE, '   ')).toBeNull();
    expect(resolveTimezone('Mars', '')).toBeNull();
    expect(resolveTimezone(null, '')).toBeNull();
  });
});

describe('validateLeagueName', () => {
  it('requires a non-blank name', () => {
    expect(validateLeagueName('')).toBe('Enter a league name.');
    expect(validateLeagueName('   ')).toBe('Enter a league name.');
  });

  it('accepts a name and rejects an over-long one', () => {
    expect(validateLeagueName(' Sunday League ')).toBeNull();
    expect(validateLeagueName('x'.repeat(101))).toMatch(/100 characters/);
  });
});

describe('normalizeInviteCode', () => {
  it('trims and uppercases', () => {
    expect(normalizeInviteCode('  ab12cd \n')).toBe('AB12CD');
    expect(normalizeInviteCode('')).toBe('');
  });
});

describe('redeemErrorMessage', () => {
  it('maps 22023 to the friendly text', () => {
    expect(redeemErrorMessage({ code: '22023', message: 'this invite has expired' })).toBe(
      'That code is invalid, expired or used up'
    );
  });

  it('says when viewer invites were turned off (55000)', () => {
    expect(
      redeemErrorMessage({ code: '55000', message: 'viewer invites are turned off for this team' })
    ).toBe(VIEWER_INVITES_OFF_REDEEM_MESSAGE);
    expect(redeemErrorMessage({ code: '55000', message: 'something else' })).toBe('Could not join the league.');
  });

  it('never shows raw error text: a FriendlyError as it is, anything else the fallback', () => {
    expect(redeemErrorMessage(new FriendlyError('Sign in first.'))).toBe('Sign in first.');
    expect(redeemErrorMessage({ code: '42501', message: 'not signed in' })).toBe('Could not join the league.');
    expect(redeemErrorMessage(new Error('boom'))).toBe('Could not join the league.');
    expect(redeemErrorMessage(null)).toBe('Could not join the league.');
  });
});

describe('createLeagueErrorMessage', () => {
  it('explains an unknown timezone', () => {
    expect(
      createLeagueErrorMessage({ code: '22023', message: 'unknown timezone: Mars/Base' })
    ).toMatch(/timezone/i);
  });

  it('never shows raw error text: a FriendlyError as it is, anything else the fallback', () => {
    expect(createLeagueErrorMessage(new FriendlyError('Sign in first.'))).toBe('Sign in first.');
    expect(createLeagueErrorMessage({ code: '22023', message: 'league name is required' })).toBe(
      'Could not create the league.'
    );
    expect(createLeagueErrorMessage(new Error('boom'))).toBe('Could not create the league.');
    expect(createLeagueErrorMessage(undefined)).toBe('Could not create the league.');
  });
});

describe('parseRedeemResult', () => {
  it('reads the league and organization ids', () => {
    expect(
      parseRedeemResult({ organization_id: 'O1', league_id: 'L1', team_id: null, role: 'viewer', changed: true })
    ).toEqual({ organizationId: 'O1', leagueId: 'L1', teamId: null, role: 'viewer' });
  });

  it('reads an organization invite, which has no league', () => {
    expect(parseRedeemResult({ organization_id: 'O1', league_id: null, team_id: null, role: 'admin' })).toEqual({
      organizationId: 'O1',
      leagueId: null,
      teamId: null,
      role: 'admin',
    });
  });

  it('throws on a malformed payload', () => {
    expect(() => parseRedeemResult(null)).toThrow();
    expect(() => parseRedeemResult({ role: 'viewer' })).toThrow();
    expect(() => parseRedeemResult({ organization_id: null, league_id: null })).toThrow();
  });
});

describe('validateOrganizationName', () => {
  it('needs 1 to 100 characters after trimming', () => {
    expect(validateOrganizationName(' Sunday Org ')).toBeNull();
    expect(validateOrganizationName('   ')).toBe('Enter an organization name.');
    expect(validateOrganizationName('x'.repeat(101))).toBe('Organization names can be at most 100 characters.');
  });
});

describe('createOrganizationErrorMessage', () => {
  it('explains the database refusals', () => {
    expect(createOrganizationErrorMessage({ code: '22023', message: 'unknown timezone: X' })).toBe(
      UNKNOWN_TIMEZONE_MESSAGE
    );
    expect(
      createOrganizationErrorMessage({ code: '22023', message: 'organization name must be 1 to 100 characters' })
    ).toBe('Organization names must be 1 to 100 characters.');
    expect(
      createOrganizationErrorMessage({ code: '22023', message: 'league name must be 1 to 100 characters' })
    ).toBe('League names must be 1 to 100 characters.');
  });

  it('never shows raw error text', () => {
    expect(createOrganizationErrorMessage(new FriendlyError('Sign in first.'))).toBe('Sign in first.');
    expect(createOrganizationErrorMessage({ code: '42501', message: 'not signed in' })).toBe(
      'Could not create the organization.'
    );
    expect(createOrganizationErrorMessage(null)).toBe('Could not create the organization.');
  });
});
