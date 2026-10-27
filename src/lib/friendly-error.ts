/**
 * An error whose message was written for people: a form check, a missing league or season, a
 * refusal explained in plain words. Error mappers such as `rosterErrorMessage` show these as they
 * are, and give any other error without a database code (a network failure, a bug) their own
 * fallback text instead, so raw technical text never reaches a screen.
 */
export class FriendlyError extends Error {
  readonly friendly = true;
}

/**
 * The text for a screen that could not load: a `FriendlyError` is shown as it is, anything else (a
 * query's own `Error`, which carries server or parser wording such as "Invalid game state: missing
 * ...") gets `fallback`, so raw technical text never reaches a screen.
 */
export function friendlyLoadError(error: unknown, fallback: string): string {
  return error instanceof FriendlyError && error.message ? error.message : fallback;
}
