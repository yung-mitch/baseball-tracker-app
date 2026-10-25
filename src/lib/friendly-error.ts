/**
 * An error whose message was written for people: a form check, a missing league or season, a
 * refusal explained in plain words. Error mappers such as `rosterErrorMessage` show these as they
 * are, and give any other error without a database code (a network failure, a bug) their own
 * fallback text instead, so raw technical text never reaches a screen.
 */
export class FriendlyError extends Error {
  readonly friendly = true;
}
