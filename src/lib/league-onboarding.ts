/** Pure helpers for creating and joining a league (onboarding and Settings). */

export const DEFAULT_TIMEZONE = 'America/New_York';

/** Label of the free-text choice; the server validates what is typed. */
export const OTHER_TIMEZONE = 'Other';

export const MAX_LEAGUE_NAME_LENGTH = 100;

export const TIMEZONE_CHOICES = [
  { label: 'Eastern', zone: 'America/New_York' },
  { label: 'Central', zone: 'America/Chicago' },
  { label: 'Mountain', zone: 'America/Denver' },
  { label: 'Arizona', zone: 'America/Phoenix' },
  { label: 'Pacific', zone: 'America/Los_Angeles' },
  { label: 'Alaska', zone: 'America/Anchorage' },
  { label: 'Hawaii', zone: 'Pacific/Honolulu' },
] as const;

/** Chip labels in display order, ending with Other. */
export const TIMEZONE_LABELS: readonly string[] = [
  ...TIMEZONE_CHOICES.map((c) => c.label),
  OTHER_TIMEZONE,
];

/** The IANA zone for the chosen label (or the typed text for Other); null when unusable. */
export function resolveTimezone(label: string | null, otherText: string): string | null {
  if (label === OTHER_TIMEZONE) return otherText.trim() || null;
  return TIMEZONE_CHOICES.find((c) => c.label === label)?.zone ?? null;
}

/** The chip that shows a saved zone: its listed label, or Other for any other zone. */
export function timezoneLabel(zone: string): string {
  return TIMEZONE_CHOICES.find((c) => c.zone === zone)?.label ?? OTHER_TIMEZONE;
}

/**
 * Whether `zone` is an IANA zone name exactly as `Intl` writes it. The database
 * (`create_league`, `leagues_settings_guard`) wants an exact `pg_timezone_names` name, so case
 * variants ("america/chicago") and offsets ("+05:00", which Postgres reads with the opposite
 * sign to Intl) are refused here too, although `Intl` would resolve them.
 */
export function isKnownTimezone(zone: string): boolean {
  if (!zone || /^[+-]/.test(zone)) return false;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone === zone;
  } catch {
    return false;
  }
}

/**
 * The first problem with a league's settings, or null: the name (`validateLeagueName`), then
 * the zone (`isKnownTimezone`). The same rules as `leagues_settings_guard` on the server.
 */
export function validateLeagueSettings({
  name,
  timezone,
}: {
  name: string;
  timezone: string;
}): string | null {
  return validateLeagueName(name) ?? (isKnownTimezone(timezone) ? null : UNKNOWN_TIMEZONE_MESSAGE);
}

export function validateLeagueName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter a league name.';
  if (trimmed.length > MAX_LEAGUE_NAME_LENGTH) {
    return `League names can be at most ${MAX_LEAGUE_NAME_LENGTH} characters.`;
  }
  return null;
}

export function normalizeInviteCode(code: string): string {
  return code.trim().toUpperCase();
}

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

function errorCode(error: ErrorLike): string | null {
  return error && typeof error.code === 'string' ? error.code : null;
}

function errorText(error: ErrorLike): string | null {
  return error && typeof error.message === 'string' && error.message ? error.message : null;
}

export const INVALID_CODE_MESSAGE = 'That code is invalid, expired or used up';

/** redeem_invite raises 22023 for every code that cannot be used. */
export function redeemErrorMessage(error: ErrorLike): string {
  if (errorCode(error) === '22023') return INVALID_CODE_MESSAGE;
  return errorText(error) ?? 'Could not join the league.';
}

export const UNKNOWN_TIMEZONE_MESSAGE =
  'That timezone was not recognised. Pick one from the list or enter a name like America/Chicago.';

export function createLeagueErrorMessage(error: ErrorLike): string {
  const message = errorText(error);
  if (errorCode(error) === '22023' && message?.startsWith('unknown timezone')) {
    return UNKNOWN_TIMEZONE_MESSAGE;
  }
  return message ?? 'Could not create the league.';
}

/**
 * Shown when a league was created or joined but the memberships could not be reloaded, so it
 * cannot be opened yet. Trying again only reloads; it never creates or redeems a second time.
 */
export const LEAGUE_RELOAD_FAILED_MESSAGE =
  'You are in the league, but your leagues could not be reloaded. Check your connection and try again.';

export type RedeemResult = { leagueId: string; teamId: string | null; role: string | null };

/** Reads the jsonb returned by redeem_invite. */
export function parseRedeemResult(json: unknown): RedeemResult {
  const value = json as { league_id?: unknown; team_id?: unknown; role?: unknown } | null;
  if (!value || typeof value.league_id !== 'string') {
    throw new Error('Unexpected response from the server.');
  }
  return {
    leagueId: value.league_id,
    teamId: typeof value.team_id === 'string' ? value.team_id : null,
    role: typeof value.role === 'string' ? value.role : null,
  };
}
