import { FriendlyError } from '@/lib/friendly-error';

/**
 * After a scoring write fails, the write may still have reached the server (only the answer
 * was lost), so tapping again could record it twice. The screens therefore show the state the
 * server reports and ask the scorer to look before trying again.
 */
export const CHECK_COUNT_HINT = 'Check the count before trying again.';

/** How long a scoring write may take before the app gives up waiting on it. */
export const SCORING_TIMEOUT_MS = 15_000;

/** A scoring write that took longer than SCORING_TIMEOUT_MS and was abandoned. */
export class ScoringTimeoutError extends Error {
  constructor() {
    super(`That took too long. ${CHECK_COUNT_HINT}`);
    this.name = 'ScoringTimeoutError';
  }
}

/** What a scoring screen says when the game (or part of it) could not be loaded. */
export const LOAD_GAME_ERROR = "Couldn't load the game. Check your connection and try again.";

export const STALE_STATE_MESSAGE =
  'This game changed on another device, or your last tap already went through. The screen now shows the latest; check it before trying again.';

function codeOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : '';
}

function rawMessageOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'message' in error
    ? String((error as { message: unknown }).message)
    : '';
}

/**
 * Plain words for a failed scoring write. A `FriendlyError` or a timeout is shown as it is;
 * a database refusal is matched by its SQLSTATE (and, for 55000, the two pinned phrases);
 * anything else gets the fallback, never the raw text.
 */
export function scoringErrorMessage(error: unknown): string {
  if (error instanceof FriendlyError || error instanceof ScoringTimeoutError) return error.message;
  const code = codeOf(error);
  if (code === '40001') return STALE_STATE_MESSAGE;
  if (code === '55000') {
    const raw = rawMessageOf(error).toLowerCase();
    if (raw.includes('pitch limit reached')) {
      return 'Pitch limit reached. Make a pitching change before the next batter.';
    }
    if (raw.includes('must rest')) return 'That pitcher must rest today. Only league staff can override.';
    return "This game isn't being scored right now.";
  }
  if (code === '22023') {
    return "That play isn't possible from the current situation. Check the runners and try again.";
  }
  if (code === 'P0002' || code === '42501') return "You can't score this game.";
  return `Couldn't reach the server. ${CHECK_COUNT_HINT}`;
}

/**
 * True for the error a stale write (40001) becomes. The write was refused and nothing was written,
 * so a form that keeps its version may take the latest one the screen now shows and be sent again.
 */
export function isStaleStateError(error: unknown): boolean {
  return error instanceof FriendlyError && error.message === STALE_STATE_MESSAGE;
}

/** The text a scoring screen shows for a failed write. */
export function scoringErrorText(error: unknown): string {
  return scoringErrorMessage(error);
}
