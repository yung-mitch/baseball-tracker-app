import { FriendlyError } from '@/lib/friendly-error';
import {
  CHECK_COUNT_HINT,
  ScoringTimeoutError,
  STALE_STATE_MESSAGE,
  isStaleStateError,
  scoringErrorMessage,
  scoringErrorText,
} from '@/lib/scoring-errors';

const FALLBACK = `Couldn't reach the server. ${CHECK_COUNT_HINT}`;
const SERVER_FALLBACK = `Something went wrong. ${CHECK_COUNT_HINT}`;

describe('scoringErrorMessage', () => {
  it('shows a FriendlyError and a timeout as they are', () => {
    expect(scoringErrorMessage(new FriendlyError('Plain words.'))).toBe('Plain words.');
    expect(scoringErrorMessage(new ScoringTimeoutError())).toBe(`That took too long. ${CHECK_COUNT_HINT}`);
  });

  it('explains a stale write (40001)', () => {
    expect(scoringErrorMessage({ code: '40001', message: 'game state changed' })).toBe(STALE_STATE_MESSAGE);
    expect(STALE_STATE_MESSAGE).toBe(
      'This game changed on another device, or your last tap already went through. The screen now shows the latest; check it before trying again.'
    );
  });

  it('tells the 55000 refusals apart by their pinned phrases', () => {
    expect(scoringErrorMessage({ code: '55000', message: 'pitcher x: pitch limit reached (95)' })).toBe(
      'Pitch limit reached. Make a pitching change before the next batter.'
    );
    expect(scoringErrorMessage({ code: '55000', message: 'pitcher x must rest 2 more days' })).toBe(
      'That pitcher must rest today. Only league staff can override.'
    );
    expect(scoringErrorMessage({ code: '55000', message: 'game g is final and is not being scored' })).toBe(
      "This game isn't being scored right now."
    );
  });

  it('explains an impossible play (22023) and a refusal of permission', () => {
    expect(scoringErrorMessage({ code: '22023', message: 'runner r is not on base 2' })).toBe(
      "That play isn't possible from the current situation. Check the runners and try again."
    );
    expect(scoringErrorMessage({ code: 'P0002', message: 'game not found' })).toBe("You can't score this game.");
    expect(scoringErrorMessage({ code: '42501', message: 'not allowed' })).toBe("You can't score this game.");
  });

  it('gives a network failure (no code) the network fallback and never the raw text', () => {
    const failures = [
      new Error('boom'),
      { message: 'FetchError: boom' },
      { code: '', message: 'boom' },
      { code: undefined, message: 'boom' },
      'boom',
      null,
      undefined,
      42,
    ];
    for (const error of failures) {
      expect(scoringErrorMessage(error)).toBe(FALLBACK);
    }
  });

  it('gives an unmapped refusal the server answered (it has a code) the generic fallback, not the network one', () => {
    const refusals = [
      { code: '23514', message: 'boom' },
      { code: 'XX000', message: 'boom' },
      { code: 'PGRST202', message: 'boom' },
    ];
    for (const error of refusals) {
      expect(scoringErrorMessage(error)).toBe(SERVER_FALLBACK);
    }
    expect(SERVER_FALLBACK).toBe('Something went wrong. Check the count before trying again.');
  });

  it('scoringErrorText is the same mapper', () => {
    expect(scoringErrorText({ code: '40001', message: 'x' })).toBe(STALE_STATE_MESSAGE);
    expect(scoringErrorText(new Error('boom'))).toBe(FALLBACK);
  });
});

describe('isStaleStateError', () => {
  it('is true for the error a refused stale write is turned into', () => {
    expect(isStaleStateError(new FriendlyError(scoringErrorMessage({ code: '40001', message: 'x' })))).toBe(true);
  });

  it('is false for every other failure', () => {
    expect(isStaleStateError(new FriendlyError('Plain words.'))).toBe(false);
    expect(isStaleStateError(new ScoringTimeoutError())).toBe(false);
    expect(isStaleStateError(new Error('boom'))).toBe(false);
    expect(isStaleStateError(null)).toBe(false);
  });
});
