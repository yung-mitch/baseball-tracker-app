import { FriendlyError } from '@/lib/friendly-error';
import {
  ABBREVIATION_MESSAGE,
  badgeTextColor,
  COLOR_MESSAGE,
  contrastRatio,
  defaultAbbreviation,
  INVALID_DETAILS_MESSAGE,
  relativeLuminance,
  SHORT_NAME_MESSAGE,
  STAFF_EMAIL_MESSAGE,
  STAFF_NAME_MESSAGE,
  STAFF_PHONE_MESSAGE,
  STAFF_TITLE_MESSAGE,
  TEAM_NAME_MESSAGE,
  TEAM_PALETTE,
  teamErrorMessage,
  teamLook,
  validateStaffInput,
  validateTeamInput,
  type TeamInput,
} from '@/lib/team';

const team = (patch: Partial<TeamInput> = {}): TeamInput => ({
  name: 'Hawks',
  shortName: '',
  abbreviation: '',
  primaryColor: '',
  secondaryColor: '',
  ...patch,
});

describe('TEAM_PALETTE', () => {
  it('has 12 named #RRGGBB colours, no two alike', () => {
    expect(TEAM_PALETTE).toHaveLength(12);
    for (const c of TEAM_PALETTE) {
      expect(c.name).toBeTruthy();
      expect(c.hex).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(new Set(TEAM_PALETTE.map((c) => c.hex)).size).toBe(12);
    expect(new Set(TEAM_PALETTE.map((c) => c.name)).size).toBe(12);
  });

  it.each(TEAM_PALETTE.map((c) => [c.name, c.hex]))(
    '%s reads on both the light and the dark background (3:1)',
    (_name, hex) => {
      expect(contrastRatio(hex, '#FFFFFF')).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(hex, '#000000')).toBeGreaterThanOrEqual(3);
    }
  );
});

describe('relativeLuminance and contrastRatio', () => {
  it('follows WCAG 2.x', () => {
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1);
    expect(relativeLuminance('#000000')).toBe(0);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21);
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21);
    expect(contrastRatio('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2);
  });
});

describe('badgeTextColor', () => {
  it.each([
    ['white', '#FFFFFF', '#000000'],
    ['black', '#000000', '#FFFFFF'],
    ['yellow', '#FFD600', '#000000'],
    ['navy', '#1A237E', '#FFFFFF'],
    ['lowercase navy', '#1a237e', '#FFFFFF'],
  ])('%s gets %s text', (_label, hex, text) => {
    expect(badgeTextColor(hex)).toBe(text);
  });

  it('picks the higher-contrast colour, which is always at least 4.5:1', () => {
    // A mid grey on either side of the crossover (luminance ~0.179).
    expect(badgeTextColor('#757575')).toBe('#FFFFFF');
    expect(badgeTextColor('#767676')).toBe('#000000');
    for (const { hex } of TEAM_PALETTE) {
      expect(contrastRatio(hex, badgeTextColor(hex))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('treats a value that is not #RRGGBB as white', () => {
    expect(badgeTextColor('navy')).toBe('#000000');
  });
});

describe('defaultAbbreviation', () => {
  it.each([
    ['Hawks', 'HAW'],
    ['Blue Jays', 'BJ'],
    ['  red   sox  ', 'RS'],
    ['Los Angeles Golden Bears', 'LAG'],
    ['A', 'A'],
    ["St. Mary's 2nd XI", 'SM2'],
    ['', ''],
    ['  ', ''],
  ])('%j → %j', (name, expected) => {
    expect(defaultAbbreviation(name)).toBe(expected);
  });
});

describe('teamLook', () => {
  it('maps an embedded teams row', () => {
    expect(
      teamLook({ name: 'Hawks', abbreviation: 'HAW', primary_color: '#8B1E3F', secondary_color: null })
    ).toEqual({ name: 'Hawks', abbreviation: 'HAW', primaryColor: '#8B1E3F', secondaryColor: null });
  });
});

describe('validateTeamInput', () => {
  it('trims, uppercases the abbreviation and colours, and turns blanks into null', () => {
    expect(
      validateTeamInput(
        team({ name: '  Hawks ', shortName: ' HWK ', abbreviation: ' haw ', primaryColor: '#8b1e3f', secondaryColor: ' ' })
      )
    ).toEqual({
      values: {
        name: 'Hawks',
        short_name: 'HWK',
        abbreviation: 'HAW',
        primary_color: '#8B1E3F',
        secondary_color: null,
      },
    });
    expect(validateTeamInput(team()).values).toEqual({
      name: 'Hawks',
      short_name: null,
      abbreviation: null,
      primary_color: null,
      secondary_color: null,
    });
  });

  it('needs a name of 1 to 60 characters after trimming', () => {
    expect(validateTeamInput(team({ name: '' })).errors).toEqual({ name: TEAM_NAME_MESSAGE });
    expect(validateTeamInput(team({ name: ' \t ' })).errors).toEqual({ name: TEAM_NAME_MESSAGE });
    expect(validateTeamInput(team({ name: 'x'.repeat(61) })).errors).toEqual({ name: TEAM_NAME_MESSAGE });
    expect(validateTeamInput(team({ name: 'x'.repeat(60) })).values?.name).toHaveLength(60);
    expect(validateTeamInput(team({ name: ` ${'x'.repeat(60)} ` })).values?.name).toHaveLength(60);
    expect(validateTeamInput(team({ name: 'X' })).values?.name).toBe('X');
  });

  it('allows a short name of up to 8 characters', () => {
    expect(validateTeamInput(team({ shortName: 'ABCDEFGH' })).values?.short_name).toBe('ABCDEFGH');
    expect(validateTeamInput(team({ shortName: 'ABCDEFGHI' })).errors).toEqual({ shortName: SHORT_NAME_MESSAGE });
  });

  it('allows an abbreviation of 1 to 4 letters or digits', () => {
    expect(validateTeamInput(team({ abbreviation: 'A' })).values?.abbreviation).toBe('A');
    expect(validateTeamInput(team({ abbreviation: 'b2b4' })).values?.abbreviation).toBe('B2B4');
    for (const bad of ['ABCDE', 'A-B', 'A B', 'É']) {
      expect(validateTeamInput(team({ abbreviation: bad })).errors).toEqual({ abbreviation: ABBREVIATION_MESSAGE });
    }
  });

  it('allows #RRGGBB colours or blank', () => {
    expect(validateTeamInput(team({ primaryColor: '#000000', secondaryColor: '#ffffff' })).values).toMatchObject({
      primary_color: '#000000',
      secondary_color: '#FFFFFF',
    });
    for (const bad of ['#12345', '#1234567', '123456', 'navy', '#GGGGGG']) {
      expect(validateTeamInput(team({ primaryColor: bad })).errors).toEqual({ primaryColor: COLOR_MESSAGE });
      expect(validateTeamInput(team({ secondaryColor: bad })).errors).toEqual({ secondaryColor: COLOR_MESSAGE });
    }
  });

  it('reports every field at once', () => {
    expect(
      validateTeamInput({ name: '', shortName: 'x'.repeat(9), abbreviation: '!!', primaryColor: 'red', secondaryColor: 'blue' })
        .errors
    ).toEqual({
      name: TEAM_NAME_MESSAGE,
      shortName: SHORT_NAME_MESSAGE,
      abbreviation: ABBREVIATION_MESSAGE,
      primaryColor: COLOR_MESSAGE,
      secondaryColor: COLOR_MESSAGE,
    });
  });
});

describe('validateStaffInput', () => {
  it('trims and turns blank optional fields into null', () => {
    expect(validateStaffInput({ name: ' Coach Ruiz ', title: ' Head Coach ', email: ' ', phone: '' })).toEqual({
      values: { name: 'Coach Ruiz', title: 'Head Coach', email: null, phone: null },
    });
    expect(validateStaffInput({ name: 'Coach', title: '' }).values).toEqual({
      name: 'Coach',
      title: null,
      email: null,
      phone: null,
    });
  });

  it('needs a name of 1 to 80 characters', () => {
    expect(validateStaffInput({ name: '  ', title: '' }).errors).toEqual({ name: STAFF_NAME_MESSAGE });
    expect(validateStaffInput({ name: 'n'.repeat(81), title: '' }).errors).toEqual({ name: STAFF_NAME_MESSAGE });
    expect(validateStaffInput({ name: 'n'.repeat(80), title: '' }).values?.name).toHaveLength(80);
  });

  it('allows a title of up to 60 characters', () => {
    expect(validateStaffInput({ name: 'C', title: 't'.repeat(60) }).values?.title).toHaveLength(60);
    expect(validateStaffInput({ name: 'C', title: 't'.repeat(61) }).errors).toEqual({ title: STAFF_TITLE_MESSAGE });
  });

  it('checks the email the way the database does', () => {
    expect(validateStaffInput({ name: 'C', title: '', email: 'coach.one@example.test' }).values?.email).toBe(
      'coach.one@example.test'
    );
    for (const bad of ['coach', 'coach @example.test', 'coach@example', `${'e'.repeat(243)}@example.test`]) {
      expect(validateStaffInput({ name: 'C', title: '', email: bad }).errors).toEqual({ email: STAFF_EMAIL_MESSAGE });
    }
  });

  it('checks the phone the way the database does', () => {
    for (const ok of ['+1 (555) 123-4567', '555.123.4567', '5'.repeat(30)]) {
      expect(validateStaffInput({ name: 'C', title: '', phone: ok }).values?.phone).toBe(ok);
    }
    for (const bad of ['call me', '(--)', '5'.repeat(31), '555 x12']) {
      expect(validateStaffInput({ name: 'C', title: '', phone: bad }).errors).toEqual({ phone: STAFF_PHONE_MESSAGE });
    }
  });
});

describe('teamErrorMessage', () => {
  const check = (constraint: string, table = 'teams') => ({
    code: '23514',
    message: `new row for relation "${table}" violates check constraint "${constraint}"`,
  });

  it('names the CHECK that refused, never the raw text', () => {
    expect(teamErrorMessage(check('teams_name_length'))).toBe(TEAM_NAME_MESSAGE);
    expect(teamErrorMessage(check('teams_abbreviation_format'))).toMatch(/^Abbreviations are 1 to 4/);
    expect(teamErrorMessage(check('teams_abbreviation_check'))).toMatch(/^Abbreviations are 1 to 4/);
    expect(teamErrorMessage(check('teams_primary_color_check'))).toMatch(/^Team colours/);
    expect(teamErrorMessage(check('teams_short_name_length'))).toMatch(/^Short names/);
    expect(teamErrorMessage(check('team_staff_name_length', 'team_staff'))).toBe(STAFF_NAME_MESSAGE);
    expect(teamErrorMessage(check('team_staff_title_length', 'team_staff'))).toMatch(/^Titles/);
    expect(teamErrorMessage(check('team_staff_email_format', 'team_staff'))).toBe(STAFF_EMAIL_MESSAGE);
    expect(teamErrorMessage(check('team_staff_phone_format', 'team_staff'))).toBe(STAFF_PHONE_MESSAGE);
    expect(teamErrorMessage(check('something_else'))).toBe(INVALID_DETAILS_MESSAGE);
  });

  it('maps the other database codes to plain text', () => {
    expect(teamErrorMessage({ code: '42501', message: 'new row violates row-level security policy' })).toBe(
      "You don't have permission to do that."
    );
    expect(teamErrorMessage({ code: '22023', message: 'raw' })).toBe(INVALID_DETAILS_MESSAGE);
    expect(teamErrorMessage({ code: 'P0002', message: 'raw' })).toMatch(/no longer exists/);
    expect(teamErrorMessage({ code: '23505', message: 'duplicate key' })).toBe('Could not save the team.');
    expect(teamErrorMessage({ code: '23505', message: 'raw' }, 'Could not save the staff member.')).toBe(
      'Could not save the staff member.'
    );
  });

  it("shows the app's own errors (FriendlyErrors, which carry no code) and nothing raw", () => {
    expect(teamErrorMessage(new FriendlyError('Enter a team name.'))).toBe('Enter a team name.');
    expect(teamErrorMessage(new Error('TypeError: Network request failed'))).toBe('Could not save the team.');
    expect(
      teamErrorMessage({ code: '', message: 'TypeError: Network request failed' }, 'Could not load the teams.')
    ).toBe('Could not load the teams.');
    expect(teamErrorMessage(null)).toBe('Could not save the team.');
  });
});
