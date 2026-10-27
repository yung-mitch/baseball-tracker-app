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

/**
 * The fallback for a refusal the server did answer (it carries a code) that no rule above maps,
 * such as a CHECK failure (23514). "Couldn't reach the server" would send the scorer looking for
 * a network problem that isn't there.
 */
export const SCORING_SERVER_ERROR = `Something went wrong. ${CHECK_COUNT_HINT}`;

/** The fallback for a failure with no code: the request never got an answer (a network failure). */
export const SCORING_NETWORK_ERROR = `Couldn't reach the server. ${CHECK_COUNT_HINT}`;

function codeOf(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? (error as { code: unknown }).code
      : null;
  return code === null || code === undefined ? '' : String(code);
}

function rawMessageOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'message' in error
    ? String((error as { message: unknown }).message)
    : '';
}

/**
 * Plain words for a failed scoring write. A `FriendlyError` or a timeout is shown as it is;
 * a database refusal is matched by its SQLSTATE (and, for 55000, the two pinned phrases).
 * Anything else gets a fallback, never the raw text: `SCORING_SERVER_ERROR` when the error has a
 * code (the server answered), `SCORING_NETWORK_ERROR` when it has none.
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
  return code !== '' ? SCORING_SERVER_ERROR : SCORING_NETWORK_ERROR;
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
