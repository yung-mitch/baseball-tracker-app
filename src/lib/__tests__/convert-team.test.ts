import { menuPlacement } from '@/components/ui';
import {
  buildConvertMappings,
  CONVERT_FAILED_MESSAGE,
  convertErrorMessage,
  NEW_PLAYER_NAME_MESSAGE,
  placeholderLabel,
  TWO_SLOTS_MESSAGE,
  type ConvertChoice,
} from '@/lib/convert-team';

jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const PLACEHOLDERS = [
  { playerId: 'b1', slot: 1, games: 3 },
  { playerId: 'b2', slot: 2, games: 3 },
  { playerId: 'p0', slot: 0, games: 3 },
];

describe('convert a name-only team (D-155)', () => {
  it('labels placeholders', () => {
    expect(placeholderLabel(3)).toBe('Batter 3');
    expect(placeholderLabel(0)).toBe('Pitcher');
  });

  it('sends picks and new players, leaves kept placeholders out, and lets the pitcher also bat', () => {
    const choices = new Map<string, ConvertChoice>([
      ['b1', { kind: 'player', playerId: 'ann' }],
      ['b2', { kind: 'new', firstName: ' Jake ', lastName: '' }],
      ['p0', { kind: 'player', playerId: 'ann' }],
    ]);
    expect(buildConvertMappings(PLACEHOLDERS, choices)).toEqual({
      mappings: [
        { placeholder_id: 'b1', player_id: 'ann' },
        { placeholder_id: 'b2', first_name: 'Jake', last_name: '' },
        { placeholder_id: 'p0', player_id: 'ann' },
      ],
      error: null,
    });
    expect(buildConvertMappings(PLACEHOLDERS, new Map())).toEqual({ mappings: [], error: null });
  });

  it('refuses a nameless new player and one player in two batting slots', () => {
    expect(buildConvertMappings(PLACEHOLDERS, new Map([['b1', { kind: 'new', firstName: ' ', lastName: '' }]])).error).toBe(
      NEW_PLAYER_NAME_MESSAGE
    );
    expect(
      buildConvertMappings(
        PLACEHOLDERS,
        new Map<string, ConvertChoice>([
          ['b1', { kind: 'player', playerId: 'ann' }],
          ['b2', { kind: 'player', playerId: 'ann' }],
        ])
      ).error
    ).toBe(TWO_SLOTS_MESSAGE);
  });

  it('turns refusals into sentences, never raw server text', () => {
    expect(convertErrorMessage({ code: '42501', message: 'x' })).toBe('Only owners can convert a team.');
    expect(convertErrorMessage({ code: '55000', message: 'x' })).toMatch(/scheduled, under way or suspended/);
    expect(convertErrorMessage({ code: '22023', message: 'player p is picked for two batting slots' })).toBe(TWO_SLOTS_MESSAGE);
    expect(convertErrorMessage({ code: '22023', message: 'player p already played in one of the games' })).toMatch(
      /already played/
    );
    expect(convertErrorMessage({ code: '22023', message: 'team t is not a name-only team' })).toBe(
      'This team already has a full roster.'
    );
    expect(convertErrorMessage(new Error('fetch failed'))).toBe(CONVERT_FAILED_MESSAGE);
  });
});

describe('menuPlacement (D-150)', () => {
  const window = { width: 400, height: 800 };

  it('opens under the field, as wide as it', () => {
    expect(menuPlacement({ x: 16, y: 100, width: 300, height: 48 }, window)).toEqual({
      left: 16, width: 300, top: 152, maxHeight: 320,
    });
  });

  it('opens upward near the bottom of the window, and never runs off the side', () => {
    const place = menuPlacement({ x: 200, y: 700, width: 300, height: 48 }, window);
    expect(place).toMatchObject({ bottom: 104, maxHeight: 320 });
    expect(place.left + place.width).toBeLessThanOrEqual(window.width - 8);
  });
});
