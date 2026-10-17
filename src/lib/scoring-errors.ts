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

/** The text a scoring screen shows for a failed write. */
export function scoringErrorText(error: Error): string {
  return error instanceof ScoringTimeoutError ? error.message : `${error.message} ${CHECK_COUNT_HINT}`;
}
