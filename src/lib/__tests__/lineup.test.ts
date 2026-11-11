import { FriendlyError } from '@/lib/friendly-error';
import {
  applyDefaultLineup,
  emptyDraft,
  SAVE_LINEUP_FALLBACK,
  IN_OTHER_LINEUP_MESSAGE,
  NOT_ON_ROSTER_MESSAGE,
  saveLineupErrorMessage,
  SEASON_ARCHIVED_LINEUP_MESSAGE,
  STALE_LINEUP_START_MESSAGE,
  START_GAME_FALLBACK,
  startGameErrorMessage,
  validateDraft,
  validateLineup,
  type DraftSlot,
  type LineupSlot,
  CREATE_GAME_FALLBACK,
  createGameErrorMessage,
} from '@/lib/lineup';

const NINE: LineupSlot[] = [
  { batting_order: 1, player_id: 'p1', fielding_position: 'SS' },
  { batting_order: 2, player_id: 'p2', fielding_position: '2B' },
  { batting_order: 3, player_id: 'p3', fielding_position: 'CF' },
  { batting_order: 4, player_id: 'p4', fielding_position: '1B' },
  { batting_order: 5, player_id: 'p5', fielding_position: 'LF' },
  { batting_order: 6, player_id: 'p6', fielding_position: 'RF' },
  { batting_order: 7, player_id: 'p7', fielding_position: '3B' },
  { batting_order: 8, player_id: 'p8', fielding_position: 'C' },
  { batting_order: 9, player_id: 'p9', fielding_position: 'P' },
];

function errorsOf(slots: LineupSlot[]): string[] {
  const result = validateLineup(slots);
  return result.ok ? [] : result.errors;
}

describe('validateLineup', () => {
  it('accepts a valid nine-player lineup', () => {
    expect(validateLineup(NINE)).toEqual({ ok: true });
  });

  it('accepts a valid ten-player lineup (no maximum)', () => {
    const ten = [...NINE, { batting_order: 10, player_id: 'p10', fielding_position: 'DH' }];
    expect(validateLineup(ten)).toEqual({ ok: true });
  });

  it('accepts a long lineup with several extra hitters', () => {
    const long = [
      ...NINE,
      { batting_order: 10, player_id: 'p10', fielding_position: 'EH' },
      { batting_order: 11, player_id: 'p11', fielding_position: 'EH' },
      { batting_order: 12, player_id: 'p12', fielding_position: 'EH' },
    ];
    expect(validateLineup(long)).toEqual({ ok: true });
  });

  it('names the fielding position that is missing', () => {
    const slots = NINE.map((s) => (s.fielding_position === 'P' ? { ...s, fielding_position: 'DH' } : s));
    expect(errorsOf(slots)).toEqual(['Every fielding position needs a player. Missing: P.']);
  });

  it('fails on a duplicate player', () => {
    const slots = NINE.map((s) => (s.batting_order === 2 ? { ...s, player_id: 'p1' } : s));
    expect(errorsOf(slots)).toEqual(['A player is in the lineup more than once.']);
  });

  it('fails on a duplicate fielding position', () => {
    const slots = NINE.map((s) => (s.batting_order === 2 ? { ...s, fielding_position: 'SS' } : s));
    expect(errorsOf(slots)).toEqual([
      'A fielding position is used more than once: SS.',
      'Every fielding position needs a player. Missing: 2B.',
    ]);
  });

  it('allows multiple extra hitters but only one designated hitter', () => {
    const eh = [
      ...NINE,
      { batting_order: 10, player_id: 'p10', fielding_position: 'EH' },
      { batting_order: 11, player_id: 'p11', fielding_position: 'EH' },
    ];
    expect(validateLineup(eh)).toEqual({ ok: true });

    const dh = [
      ...NINE,
      { batting_order: 10, player_id: 'p10', fielding_position: 'DH' },
      { batting_order: 11, player_id: 'p11', fielding_position: 'DH' },
    ];
    expect(errorsOf(dh)).toEqual(['A fielding position is used more than once: DH.']);
  });

  it('fails when the batting order has a gap', () => {
    const slots = NINE.map((s) => (s.batting_order === 9 ? { ...s, batting_order: 10 } : s));
    expect(errorsOf(slots)).toEqual(['The batting order must run 1, 2, 3 with no gaps or repeats.']);
  });

  it('fails when the batting order does not start at 1', () => {
    const slots = NINE.map((s) => ({ ...s, batting_order: s.batting_order + 1 }));
    expect(errorsOf(slots)).toEqual(['The batting order must run 1, 2, 3 with no gaps or repeats.']);
  });

  it('fails on a repeated batting order number', () => {
    const slots = NINE.map((s) => (s.batting_order === 9 ? { ...s, batting_order: 8 } : s));
    expect(errorsOf(slots)).toEqual(['The batting order must run 1, 2, 3 with no gaps or repeats.']);
  });

  it('fails with fewer than nine players', () => {
    const eight = NINE.slice(0, 8).map((s) =>
      s.batting_order === 8 ? { ...s, fielding_position: 'P' } : s
    );
    expect(errorsOf(eight)).toEqual([
      'The lineup needs at least 9 players.',
      'Every fielding position needs a player. Missing: C.',
    ]);
  });

  it('fails on an empty lineup with the count and position errors', () => {
    const errors = errorsOf([]);
    expect(errors).toContain('The lineup needs at least 9 players.');
    expect(errors).toContain('Every fielding position needs a player. Missing: P, C, 1B, 2B, 3B, SS, LF, CF, RF.');
  });

  it('lists several missing positions in one message', () => {
    const slots = NINE.map((s) =>
      s.fielding_position === 'C' ? { ...s, fielding_position: 'DH' } : s.fielding_position === 'LF' ? { ...s, fielding_position: 'EH' } : s
    );
    expect(errorsOf(slots)).toEqual(['Every fielding position needs a player. Missing: C, LF.']);
  });

  it('reports every problem, not just the first', () => {
    const slots: LineupSlot[] = [
      { batting_order: 1, player_id: 'p1', fielding_position: 'SS' },
      { batting_order: 3, player_id: 'p1', fielding_position: 'SS' },
      { batting_order: 4, player_id: 'p3', fielding_position: 'CF' },
    ];
    const errors = errorsOf(slots);
    expect(errors).toHaveLength(5);
    expect(new Set(errors).size).toBe(5);
    expect(errors).toEqual(
      expect.arrayContaining([
        'The lineup needs at least 9 players.',
        'A player is in the lineup more than once.',
        'A fielding position is used more than once: SS.',
        'Every fielding position needs a player. Missing: P, C, 1B, 2B, 3B, LF, RF.',
        'The batting order must run 1, 2, 3 with no gaps or repeats.',
      ])
    );
  });
});

describe('validateDraft', () => {
  it('turns a complete draft into lineup slots numbered from 1', () => {
    const draft: DraftSlot[] = NINE.map((s) => ({
      player_id: s.player_id,
      fielding_position: s.fielding_position,
    }));
    expect(validateDraft(draft)).toEqual({ slots: NINE, errors: [] });
  });

  it('reports empty slots and still validates the filled ones', () => {
    const draft: DraftSlot[] = [
      ...NINE.map((s) => ({ player_id: s.player_id, fielding_position: s.fielding_position })),
      { player_id: null, fielding_position: null },
      { player_id: 'p11', fielding_position: null },
    ];
    const { slots, errors } = validateDraft(draft);
    expect(slots).toEqual(NINE);
    expect(errors).toEqual(['2 slots still need a player and a position. Fill or remove them.']);
  });

  it('uses singular wording for one incomplete slot', () => {
    const { errors } = validateDraft([{ player_id: null, fielding_position: null }]);
    expect(errors[0]).toBe('1 slot still needs a player and a position. Fill or remove it.');
  });

  it('creates an empty draft of the requested size', () => {
    expect(emptyDraft()).toHaveLength(9);
    expect(emptyDraft(3)).toEqual(Array(3).fill({ player_id: null, fielding_position: null }));
  });
});

const INVALID_SLOTS = "That lineup isn't valid. Check every slot has one player and one position.";

describe('saveLineupErrorMessage', () => {
  it.each([
    ['40001', 'lineup changed', 'Someone else changed this lineup. Go back, open the lineup again and redo your changes.'],
    ['42501', 'you may not edit this lineup', "You can't edit this lineup."],
    [
      '55000',
      'lineups can be changed only while the game is scheduled',
      'Lineups can be changed only while the game is scheduled. This game has started or been moved.',
    ],
    ['22023', 'p_slots must be a JSON array', INVALID_SLOTS],
    ['22023', 'each slot needs batting_order, player_id and fielding_position', INVALID_SLOTS],
    ['22023', 'batting_order must be a whole number from 1 to 32767', INVALID_SLOTS],
    ['22023', 'player_id must be a uuid', INVALID_SLOTS],
    ['22023', 'unknown fielding position XX', INVALID_SLOTS],
    ['22023', 'batting order 1 is used twice', INVALID_SLOTS],
    ['22023', 'player 16e00000 is listed twice', 'A player is in the lineup more than once.'],
    ['22023', 'every fielding position needs a player; missing: C, LF', 'Every fielding position (P, C, 1B, 2B, 3B, SS, LF, CF, RF) needs exactly one player.'],
    ['22023', 'a fielding position is used more than once', 'Every fielding position (P, C, 1B, 2B, 3B, SS, LF, CF, RF) needs exactly one player.'],
    [
      '22023',
      "player 24c00000 is not active on this team's roster in the game's season",
      NOT_ON_ROSTER_MESSAGE,
    ],
    ['22023', "player 24c00000 is already in the other team's lineup for this game", IN_OTHER_LINEUP_MESSAGE],
    [
      '55000',
      "lineups can be changed only while the game is scheduled (a postponed game's can only be cleared)",
      'Lineups can be changed only while the game is scheduled. This game has started or been moved.',
    ],
    ['55000', "the game's season is archived; its lineups cannot change", SEASON_ARCHIVED_LINEUP_MESSAGE],
    [
      '23514',
      'player p is not in the league of game g',
      "That lineup doesn't fit this game. Refresh and pick the players again.",
    ],
  ])('maps %s (%s) to plain text', (code, message, text) => {
    expect(saveLineupErrorMessage({ code, message })).toBe(text);
  });

  it('never shows raw text: unknown codes and code-less errors get the fallback', () => {
    expect(saveLineupErrorMessage({ code: 'XX000', message: 'internal boom' })).toBe(SAVE_LINEUP_FALLBACK);
    expect(saveLineupErrorMessage(new Error('TypeError: Network request failed'))).toBe(
      SAVE_LINEUP_FALLBACK
    );
    expect(saveLineupErrorMessage(null)).toBe(SAVE_LINEUP_FALLBACK);
  });

  it('shows a FriendlyError as it is', () => {
    expect(saveLineupErrorMessage(new FriendlyError('Pick a team first.'))).toBe('Pick a team first.');
  });
});

describe('startGameErrorMessage', () => {
  it.each([
    ['P0002', 'game x not found', "You can't start this game, or it no longer exists."],
    ['42501', 'new row violates row-level security policy', "You can't start this game."],
    [
      '55000',
      'game x is postponed and cannot be started',
      "This game can't be started: it isn't scheduled any more. Refresh to see its status.",
    ],
    ['22023', 'team x has no pitcher in the lineup', 'Both lineups need a pitcher (P) before the game can start.'],
    ['22023', 'team x lineup is missing fielding positions: C, LF', 'Both lineups need all nine fielding positions filled before the game can start.'],
    [
      '55000',
      "player p in team t's lineup is not active on its roster this season; fix the lineup first",
      STALE_LINEUP_START_MESSAGE,
    ],
    ['55000', 'player p is in both lineups; fix the lineup first', STALE_LINEUP_START_MESSAGE],
    [
      '55000',
      'pitcher p must rest: eligible on 2026-10-30',
      'A starting pitcher must rest. Change the pitcher, or ask an owner to override.',
    ],
    [
      '42501',
      "only league staff may override a pitcher's rest",
      "Only owners can override a pitcher's rest.",
    ],
    [
      '22023',
      'a rest override reason must be 1 to 200 characters',
      'Give a reason of 1 to 200 characters.',
    ],
    ['55000', "the game's season is archived; it cannot be started", SEASON_ARCHIVED_LINEUP_MESSAGE],
    ['55000', 'season s is archived; a game in it cannot be started', SEASON_ARCHIVED_LINEUP_MESSAGE],
  ])('maps %s to plain text', (code, message, text) => {
    expect(startGameErrorMessage({ code, message })).toBe(text);
  });

  it('never shows raw text', () => {
    expect(startGameErrorMessage({ code: 'XX000', message: 'boom' })).toBe(START_GAME_FALLBACK);
    expect(startGameErrorMessage(new Error('Network request failed'))).toBe(START_GAME_FALLBACK);
    expect(startGameErrorMessage(new FriendlyError('No league.'))).toBe('No league.');
  });
});

describe('createGameErrorMessage', () => {
  it.each([
    ['42501', 'new row violates row-level security policy', "You can't create games in this league."],
    ['23503', 'insert on games violates foreign key', 'A team or the season no longer exists. Go back and pick them again.'],
    ['23514', 'games_check', "That game isn't valid. Check both teams and try again."],
    ['23505', 'duplicate key value', 'This game was already created. Check the games list.'],
  ])('maps %s to plain text', (code, message, text) => {
    expect(createGameErrorMessage({ code, message })).toBe(text);
  });

  it('never shows raw text', () => {
    expect(createGameErrorMessage({ code: 'XX000', message: 'boom' })).toBe(CREATE_GAME_FALLBACK);
    expect(createGameErrorMessage(new Error('Network request failed'))).toBe(CREATE_GAME_FALLBACK);
    expect(createGameErrorMessage(new FriendlyError('No league.'))).toBe('No league.');
  });
});

describe('validateLineup with a null fielding position', () => {
  it('does not count unset positions as a repeat, and still needs every position', () => {
    const slots = Array.from({ length: 9 }, (_, i) => ({
      batting_order: i + 1,
      player_id: `p${i}`,
      fielding_position: null,
    }));
    const result = validateLineup(slots);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(['Every fielding position needs a player. Missing: P, C, 1B, 2B, 3B, SS, LF, CF, RF.']);
    }
  });
});

describe('applyDefaultLineup', () => {
  const slot = (player_id: string | null, fielding_position: string | null): DraftSlot => ({ player_id, fielding_position });
  const DEFAULTS = [slot('a', 'P'), slot('b', 'C'), slot('c', '1B')];

  it('copies the defaults into an empty lineup, leaving ineligible players out but keeping the position', () => {
    const result = applyDefaultLineup(emptyDraft(), DEFAULTS, new Set(['a', 'c']));
    expect(result).toHaveLength(9);
    expect(result.slice(0, 3)).toEqual([slot('a', 'P'), slot(null, 'C'), slot('c', '1B')]);
    expect(result.slice(3)).toEqual(emptyDraft(6));
  });

  it('leaves filled slots alone and skips a default player already placed elsewhere', () => {
    const current = [slot(null, null), slot('a', 'SS'), ...emptyDraft(7)];
    const result = applyDefaultLineup(current, DEFAULTS, new Set(['a', 'b', 'c']));
    expect(result[0]).toEqual(slot(null, 'P'));
    expect(result[1]).toEqual(slot('a', 'SS'));
    expect(result[2]).toEqual(slot('c', '1B'));
  });

  it('keeps the position already chosen on an empty slot', () => {
    const current = [slot(null, '3B'), ...emptyDraft(8)];
    expect(applyDefaultLineup(current, DEFAULTS, new Set(['a']))[0]).toEqual(slot('a', '3B'));
  });

  it('extends the lineup when the default is longer', () => {
    const long = Array.from({ length: 11 }, (_, i) => slot(`p${i}`, 'EH'));
    const result = applyDefaultLineup(emptyDraft(), long, new Set(long.map((s) => s.player_id as string)));
    expect(result).toHaveLength(11);
    expect(result[10]).toEqual(slot('p10', 'EH'));
  });

  it('does not change its input', () => {
    const current = emptyDraft();
    applyDefaultLineup(current, DEFAULTS, new Set(['a']));
    expect(current).toEqual(emptyDraft());
  });
});
