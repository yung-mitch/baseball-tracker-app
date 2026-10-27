import { FriendlyError } from '@/lib/friendly-error';
import type { RosterPlayer } from '@/lib/roster-api';
import { ScoringTimeoutError, STALE_STATE_MESSAGE } from '@/lib/scoring-errors';
import {
  availableSubstitutes,
  canSubmitSubstitution,
  defaultPosition,
  incomingCandidates,
  PITCHER_AT_LIMIT_MESSAGE,
  positionRequired,
  reEntryOptions,
  substitutionErrorMessage,
  SUB_TYPES,
  type SubstitutionPicks,
} from '@/lib/substitution';

const FULL: SubstitutionPicks = {
  teamId: 't',
  playerOut: 'out',
  playerIn: 'in',
  subType: 'defensive',
  position: 'SS',
};

describe('SUB_TYPES', () => {
  it('maps the six labels to the server values', () => {
    expect(SUB_TYPES.map((t) => [t.label, t.value])).toEqual([
      ['Pinch hitter', 'pinch_hit'],
      ['Pinch runner', 'pinch_run'],
      ['Defensive change', 'defensive'],
      ['Pitching change', 'pitching_change'],
      ['Courtesy runner', 'courtesy_runner'],
      ['Re-entry', 're_entry'],
    ]);
  });
});

describe('positionRequired / defaultPosition', () => {
  it('requires a position only when the new player takes the field', () => {
    expect(positionRequired('defensive')).toBe(true);
    expect(positionRequired('pitching_change')).toBe(true);
    expect(positionRequired('pinch_hit')).toBe(false);
    expect(positionRequired('pinch_run')).toBe(false);
    expect(positionRequired('courtesy_runner')).toBe(false);
    // A re-entering starter takes the field again.
    expect(positionRequired('re_entry')).toBe(true);
  });

  it('defaults to the mound for a pitching change, none for hitters and runners, else the outgoing position', () => {
    expect(defaultPosition('pitching_change', 'SS')).toBe('P');
    expect(defaultPosition('pinch_hit', 'SS')).toBeNull();
    expect(defaultPosition('courtesy_runner', 'SS')).toBeNull();
    expect(defaultPosition('defensive', 'SS')).toBe('SS');
    expect(defaultPosition('re_entry', 'SS')).toBe('SS');
    expect(defaultPosition('defensive', null)).toBeNull();
    expect(defaultPosition(null, 'SS')).toBe('SS');
  });
});

describe('canSubmitSubstitution', () => {
  it('needs team, both players, and a type', () => {
    expect(canSubmitSubstitution(FULL)).toBe(true);
    expect(canSubmitSubstitution({ ...FULL, teamId: null })).toBe(false);
    expect(canSubmitSubstitution({ ...FULL, playerOut: null })).toBe(false);
    expect(canSubmitSubstitution({ ...FULL, playerIn: null })).toBe(false);
    expect(canSubmitSubstitution({ ...FULL, subType: null })).toBe(false);
  });

  it('needs a position for defensive and pitching changes only', () => {
    expect(canSubmitSubstitution({ ...FULL, position: null })).toBe(false);
    expect(canSubmitSubstitution({ ...FULL, subType: 'pitching_change', position: null })).toBe(false);
    expect(canSubmitSubstitution({ ...FULL, subType: 'pinch_hit', position: null })).toBe(true);
    expect(canSubmitSubstitution({ ...FULL, subType: 'pinch_run', position: null })).toBe(true);
  });

  it('refuses the same player on both sides', () => {
    expect(canSubmitSubstitution({ ...FULL, playerIn: 'out' })).toBe(false);
  });

  it('needs the current pitcher going out for a pitching change', () => {
    const change = { ...FULL, subType: 'pitching_change', position: 'P' } as const;
    expect(canSubmitSubstitution({ ...change, currentPitcherId: 'out' })).toBe(true);
    // Not known yet (still loading, or the lookup failed), or somebody else.
    expect(canSubmitSubstitution({ ...change, currentPitcherId: null })).toBe(false);
    expect(canSubmitSubstitution(change)).toBe(false);
    expect(canSubmitSubstitution({ ...change, currentPitcherId: 'someone-else' })).toBe(false);
    // Other types do not care who is pitching.
    expect(canSubmitSubstitution({ ...FULL, currentPitcherId: null })).toBe(true);
  });
});

describe('availableSubstitutes', () => {
  const player = (playerId: string): RosterPlayer => ({
    entryId: `e-${playerId}`,
    playerId,
    firstName: playerId,
    lastName: 'X',
    jerseyNumber: null,
    primaryPosition: null,
    bats: null,
    throws: null,
  });

  it('leaves out everyone who is in the lineup', () => {
    const roster = [player('a'), player('b'), player('c')];
    expect(availableSubstitutes(roster, new Set(['b'])).map((p) => p.playerId)).toEqual(['a', 'c']);
    expect(availableSubstitutes([], new Set())).toEqual([]);
  });
});

describe('incomingCandidates', () => {
  const player = (playerId: string): RosterPlayer => ({
    entryId: `e-${playerId}`,
    playerId,
    firstName: playerId,
    lastName: 'X',
    jerseyNumber: null,
    primaryPosition: null,
    bats: null,
    throws: null,
  });
  const roster = [player('pitcher'), player('shortstop'), player('bench')];
  const lineup = new Set(['pitcher', 'shortstop']);
  const ids = (list: RosterPlayer[]) => list.map((p) => p.playerId);

  it('offers lineup players for a pitching change, but not the pitcher going out', () => {
    expect(ids(incomingCandidates(roster, 'pitching_change', lineup, 'pitcher'))).toEqual([
      'shortstop',
      'bench',
    ]);
  });

  it('replaces a pitcher who has no batting slot (DH style) with anyone else on the roster', () => {
    const battingOrder = new Set(['shortstop']);
    expect(ids(incomingCandidates(roster, 'pitching_change', battingOrder, 'pitcher'))).toEqual([
      'shortstop',
      'bench',
    ]);
  });

  it('offers only bench players for every other type', () => {
    for (const type of ['pinch_hit', 'pinch_run', 'defensive', 'courtesy_runner'] as const) {
      expect(ids(incomingCandidates(roster, type, lineup, 'pitcher'))).toEqual(['bench']);
    }
    expect(ids(incomingCandidates(roster, null, lineup, null))).toEqual(['bench']);
  });
});

describe('substitutionErrorMessage', () => {
  it('maps known rule violations to plain sentences', () => {
    expect(substitutionErrorMessage(new Error('player p is already in the lineup'))).toBe(
      'That player is already in the lineup.'
    );
    expect(
      substitutionErrorMessage({ code: '22023', message: 'player p is not in the lineup of team t' })
    ).toBe('The player going out is not in the lineup.');
    expect(
      substitutionErrorMessage({ message: 'player p is not the pitcher in the game for team t' })
    ).toBe('The player going out has to be the current pitcher for a pitching change.');
    expect(substitutionErrorMessage({ message: 'player p is not on base' })).toBe(
      'The player going out has to be on base for a runner change.'
    );
  });

  it('explains a refused rest override in plain words', () => {
    expect(
      substitutionErrorMessage({ code: '22023', message: 'a rest override reason must be 1 to 200 characters' })
    ).toBe('Give a reason of 1 to 200 characters.');
    expect(
      substitutionErrorMessage({ code: '42501', message: "only league staff may override a pitcher's rest" })
    ).toBe("Only league staff can override a pitcher's rest.");
    expect(substitutionErrorMessage({ code: '55000', message: 'pitcher p must rest: eligible on 2026-10-30' })).toBe(
      'That pitcher must rest today. Only league staff can override.'
    );
  });

  it('tells someone bringing back a pitcher at his limit that he cannot pitch again, not to make a change', () => {
    const text = PITCHER_AT_LIMIT_MESSAGE;
    expect(text).toBe("That pitcher has reached the pitch limit in this game and can't pitch again. Pick another pitcher.");
    expect(
      substitutionErrorMessage({
        code: '55000',
        message: 'pitch limit reached: pitcher p1 has thrown 85 pitches in this game (limit 85)',
      })
    ).toBe(text);
    expect(substitutionErrorMessage({ code: '55000', message: 'pitch limit reached' })).toBe(text);
  });

  it('explains a game that is not in progress, by message or by code', () => {
    const text = 'This game is not in progress, so substitutions are closed.';
    expect(
      substitutionErrorMessage({ code: '55000', message: 'game g is final and is not being scored' })
    ).toBe(text);
    expect(substitutionErrorMessage({ code: '55000', message: 'something else' })).toBe(text);
  });

  it('uses the scoring refusals by code and the pinned phrases, and a general line for other 22023s', () => {
    expect(substitutionErrorMessage({ code: '40001', message: 'changed' })).toBe(STALE_STATE_MESSAGE);
    expect(substitutionErrorMessage({ code: '55000', message: 'pitcher must rest' })).toBe(
      'That pitcher must rest today. Only league staff can override.'
    );
    expect(substitutionErrorMessage({ code: '22023', message: 'player x was substituted out' })).toBe(
      "That substitution isn't allowed. Check the lineup and try again."
    );
  });

  it('shows friendly errors as they are and never raw text for anything else', () => {
    expect(substitutionErrorMessage(new FriendlyError('Plain words.'))).toBe('Plain words.');
    expect(substitutionErrorMessage(new ScoringTimeoutError())).toBe(
      'That took too long. Check the count before trying again.'
    );
    const fallback = "Couldn't reach the server. Check the count before trying again.";
    expect(substitutionErrorMessage({ code: 'XX000', message: 'boom' })).toBe(
      'Something went wrong. Check the count before trying again.'
    );
    expect(substitutionErrorMessage(new Error('boom'))).toBe(fallback);
    expect(substitutionErrorMessage(42)).toBe(fallback);
  });
});

describe('reEntryOptions', () => {
  const at = (batting_order: number, player_id: string) => ({ batting_order, player_id });
  // Starters 1..4. Ann (1) and Cy (3) were replaced by Bo's bench (b1) and Di's bench (b3).
  const starting = [at(1, 'ann'), at(2, 'bob'), at(3, 'cy'), at(4, 'dee')];
  const current = [at(1, 'b1'), at(2, 'bob'), at(3, 'b3'), at(4, 'dee')];

  it('offers a replaced starter back into his own slot, for the player now holding it', () => {
    expect(reEntryOptions(starting, current, new Set())).toEqual([
      { playerIn: 'ann', playerOut: 'b1', battingOrder: 1 },
      { playerIn: 'cy', playerOut: 'b3', battingOrder: 3 },
    ]);
  });

  it('leaves out a starter who already re-entered once', () => {
    expect(reEntryOptions(starting, current, new Set(['ann']))).toEqual([
      { playerIn: 'cy', playerOut: 'b3', battingOrder: 3 },
    ]);
  });

  it('leaves out a starter who is in the lineup, and a bench player who was never a starter', () => {
    // b1 and b3 are not starters; bob and dee never left.
    const options = reEntryOptions(starting, current, new Set());
    expect(options.map((o) => o.playerIn)).not.toContain('b1');
    expect(options.map((o) => o.playerIn)).not.toContain('bob');
    expect(options.map((o) => o.playerIn)).not.toContain('dee');
  });

  it('offers nothing when nobody has been replaced, or the slot has no holder', () => {
    expect(reEntryOptions(starting, starting, new Set())).toEqual([]);
    expect(reEntryOptions(starting, [at(2, 'bob')], new Set())).toEqual([]);
    expect(reEntryOptions([], current, new Set())).toEqual([]);
  });

  it('lists the options in batting order', () => {
    const swapped = [at(3, 'cy'), at(1, 'ann')];
    expect(reEntryOptions(swapped, [at(1, 'b1'), at(3, 'b3')], new Set()).map((o) => o.battingOrder)).toEqual([1, 3]);
  });
});
