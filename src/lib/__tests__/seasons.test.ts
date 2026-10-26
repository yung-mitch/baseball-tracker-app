import {
  ARCHIVE_CURRENT_MESSAGE,
  CURRENT_ARCHIVED_MESSAGE,
  blankToNull,
  MAX_SEASON_NAME_LENGTH,
  seasonChipText,
  seasonDatesLabel,
  seasonErrorMessage,
  seasonStatusLabel,
  sortSeasons,
  validateSeasonInput,
  type SeasonRow,
} from '@/lib/seasons';

const row = (overrides: Partial<SeasonRow>): SeasonRow => ({
  id: 's',
  name: 'Season',
  startsOn: null,
  endsOn: null,
  isCurrent: false,
  archivedAt: null,
  ...overrides,
});

describe('sortSeasons', () => {
  it('puts the current season first, then live ones newest first, then archived ones', () => {
    const rows = [
      row({ id: 'archived-new', startsOn: '2026-04-01', archivedAt: '2026-10-01T00:00:00Z' }),
      row({ id: 'old', startsOn: '2024-04-01' }),
      row({ id: 'current', startsOn: '2025-04-01', isCurrent: true }),
      row({ id: 'archived-old', startsOn: '2020-04-01', archivedAt: '2021-01-01T00:00:00Z' }),
      row({ id: 'next', startsOn: '2027-04-01' }),
      row({ id: 'undated' }),
    ];

    expect(sortSeasons(rows).map((r) => r.id)).toEqual([
      'current',
      'next',
      'old',
      'undated',
      'archived-new',
      'archived-old',
    ]);
  });

  it('breaks ties by name and does not change its input', () => {
    const rows = [row({ id: 'b', name: 'B' }), row({ id: 'a', name: 'A' })];
    expect(sortSeasons(rows).map((r) => r.id)).toEqual(['a', 'b']);
    expect(rows.map((r) => r.id)).toEqual(['b', 'a']);
  });
});

describe('validateSeasonInput', () => {
  it('accepts a name with or without dates', () => {
    expect(validateSeasonInput({ name: '2027 Season' })).toBeNull();
    expect(validateSeasonInput({ name: ' Spring ', startsOn: '2027-04-01', endsOn: '2027-04-01' })).toBeNull();
    expect(validateSeasonInput({ name: 'Spring', startsOn: '', endsOn: '  ' })).toBeNull();
  });

  it('needs a name of 1 to 60 characters', () => {
    expect(validateSeasonInput({ name: '   ' })).toBe('Enter a season name.');
    expect(validateSeasonInput({ name: 'x'.repeat(MAX_SEASON_NAME_LENGTH) })).toBeNull();
    expect(validateSeasonInput({ name: 'x'.repeat(61) })).toBe(
      'Season names can be at most 60 characters.'
    );
  });

  it('refuses an end date before the start date', () => {
    expect(validateSeasonInput({ name: 'S', startsOn: '2027-08-01', endsOn: '2027-04-01' })).toBe(
      "The end date can't be before the start date."
    );
  });

  it('needs dates as real YYYY-MM-DD dates', () => {
    const bad = 'Enter dates as YYYY-MM-DD, for example 2027-04-01.';
    expect(validateSeasonInput({ name: 'S', startsOn: '4/1/2027' })).toBe(bad);
    expect(validateSeasonInput({ name: 'S', endsOn: '2027-4-1' })).toBe(bad);
    expect(validateSeasonInput({ name: 'S', startsOn: '2027-02-30' })).toBe(bad);
    expect(validateSeasonInput({ name: 'S', startsOn: '2027-13-01' })).toBe(bad);
  });
});

describe('blankToNull', () => {
  it('turns blank, missing and space-only text into null and trims the rest', () => {
    expect(blankToNull('')).toBeNull();
    expect(blankToNull('   ')).toBeNull();
    expect(blankToNull(null)).toBeNull();
    expect(blankToNull(undefined)).toBeNull();
    expect(blankToNull(' 2027-04-01 ')).toBe('2027-04-01');
  });
});

describe('seasonChipText', () => {
  it('names the season and says whether it is current or archived', () => {
    expect(seasonChipText(row({ name: '2026', isCurrent: true }))).toBe('2026 (current)');
    expect(seasonChipText(row({ name: '2025', archivedAt: '2025-12-01T00:00:00Z' }))).toBe('2025 (archived)');
    expect(seasonChipText(row({ name: 'Fall' }))).toBe('Fall');
  });
});

describe('seasonStatusLabel', () => {
  it('names current and archived seasons, and nothing else', () => {
    expect(seasonStatusLabel(row({ isCurrent: true }))).toBe('Current');
    expect(seasonStatusLabel(row({ archivedAt: '2026-10-01T00:00:00Z' }))).toBe('Archived');
    expect(seasonStatusLabel(row({}))).toBe('');
  });
});

describe('seasonDatesLabel', () => {
  it('shows whichever dates are set', () => {
    expect(seasonDatesLabel(row({ startsOn: '2027-04-01', endsOn: '2027-08-31' }))).toBe(
      '2027-04-01 to 2027-08-31'
    );
    expect(seasonDatesLabel(row({ startsOn: '2027-04-01' }))).toBe('From 2027-04-01');
    expect(seasonDatesLabel(row({ endsOn: '2027-08-31' }))).toBe('Until 2027-08-31');
    expect(seasonDatesLabel(row({}))).toBe('No dates set');
  });
});

describe('seasonErrorMessage', () => {
  it('explains the wrong-state refusals of each action', () => {
    const wrongState = { code: '55000', message: 'raw' };
    expect(seasonErrorMessage(wrongState, 'archive')).toBe(ARCHIVE_CURRENT_MESSAGE);
    expect(seasonErrorMessage(wrongState, 'make-current')).toBe(CURRENT_ARCHIVED_MESSAGE);
    // Never the last-commissioner wording the other settings screens give 55000, nor raw text.
    expect(seasonErrorMessage(wrongState, 'create')).toBe('Could not create the season.');
    expect(seasonErrorMessage(wrongState, 'unarchive')).toBe('Could not unarchive the season.');
  });

  it('uses the shared settings wording for other errors', () => {
    expect(seasonErrorMessage({ code: '42501', message: 'raw' }, 'create')).toBe(
      "You don't have permission to do that."
    );
    expect(seasonErrorMessage({ message: 'db down' }, 'unarchive')).toBe('Could not unarchive the season.');
    expect(seasonErrorMessage({ code: '', message: 'TypeError: Network request failed' }, 'create')).toBe(
      'Could not create the season.'
    );
    expect(seasonErrorMessage(null, 'create')).toBe('Could not create the season.');
  });
});
