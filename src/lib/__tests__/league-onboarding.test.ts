import {
  DEFAULT_TIMEZONE,
  OTHER_TIMEZONE,
  TIMEZONE_CHOICES,
  createLeagueErrorMessage,
  isKnownTimezone,
  normalizeInviteCode,
  parseRedeemResult,
  redeemErrorMessage,
  resolveTimezone,
  timezoneLabel,
  validateLeagueName,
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

  it('shows the message for other errors, with a fallback', () => {
    expect(redeemErrorMessage({ code: '42501', message: 'not signed in' })).toBe('not signed in');
    expect(redeemErrorMessage(new Error('offline'))).toBe('offline');
    expect(redeemErrorMessage(null)).toBe('Could not join the league.');
  });
});

describe('createLeagueErrorMessage', () => {
  it('explains an unknown timezone', () => {
    expect(
      createLeagueErrorMessage({ code: '22023', message: 'unknown timezone: Mars/Base' })
    ).toMatch(/timezone/i);
  });

  it('shows the message for other errors, with a fallback', () => {
    expect(createLeagueErrorMessage({ code: '22023', message: 'league name is required' })).toBe(
      'league name is required'
    );
    expect(createLeagueErrorMessage(undefined)).toBe('Could not create the league.');
  });
});

describe('parseRedeemResult', () => {
  it('reads the league id', () => {
    expect(parseRedeemResult({ league_id: 'L1', team_id: null, role: 'viewer' })).toEqual({
      leagueId: 'L1',
      teamId: null,
      role: 'viewer',
    });
  });

  it('throws on a malformed payload', () => {
    expect(() => parseRedeemResult(null)).toThrow();
    expect(() => parseRedeemResult({ role: 'viewer' })).toThrow();
  });
});
