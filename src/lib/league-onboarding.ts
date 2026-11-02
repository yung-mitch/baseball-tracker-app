/** Pure helpers for creating and joining a league (onboarding and Settings). */

import { FriendlyError } from '@/lib/friendly-error';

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
 * A first check of a zone name before the database (`leagues_settings_guard`, `create_league`)
 * decides: it wants an exact `pg_timezone_names` name. Refused here: anything `Intl` can't
 * resolve, offsets ("+05:00", which Postgres reads with the opposite sign to Intl), padding,
 * and names that differ from what `Intl` resolves only in case ("america/chicago").
 *
 * Any other difference is allowed, because `Intl` reports some current IANA names under older
 * aliases (Asia/Kolkata resolves to Asia/Calcutta, Europe/Kyiv to Europe/Kiev, Etc/UTC to UTC)
 * while Postgres lists the current names. A wrong name that still gets through is refused by
 * the database (22023).
 */
export function isKnownTimezone(zone: string): boolean {
  if (!zone || zone !== zone.trim() || /^[+-]/.test(zone)) return false;
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return false;
  }
  return resolved === zone || resolved.toLowerCase() !== zone.toLowerCase();
}

/**
 * The first problem with a league's settings, or null: the name (`validateLeagueName`), then
 * the zone (`isKnownTimezone`), which is checked only when it differs from `savedTimezone`,
 * as `leagues_settings_guard` does on the server. So a league whose saved zone the app would
 * refuse can still be renamed.
 */
export function validateLeagueSettings(
  { name, timezone }: { name: string; timezone: string },
  savedTimezone: string | null = null
): string | null {
  const invalidName = validateLeagueName(name);
  if (invalidName) return invalidName;
  if (timezone === savedTimezone) return null;
  return isKnownTimezone(timezone) ? null : UNKNOWN_TIMEZONE_MESSAGE;
}

export function validateLeagueName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter a league name.';
  if (trimmed.length > MAX_LEAGUE_NAME_LENGTH) {
    return `League names can be at most ${MAX_LEAGUE_NAME_LENGTH} characters.`;
  }
  return null;
}

export const MAX_ORGANIZATION_NAME_LENGTH = 100;

/** create_organization trims and needs 1 to 100 characters. */
export function validateOrganizationName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter an organization name.';
  if (trimmed.length > MAX_ORGANIZATION_NAME_LENGTH) {
    return `Organization names can be at most ${MAX_ORGANIZATION_NAME_LENGTH} characters.`;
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

/** The message of a `FriendlyError` (written for people); any other error's text is technical and never shown. */
function friendlyText(error: ErrorLike): string | null {
  return error instanceof FriendlyError && error.message ? error.message : null;
}

export const INVALID_CODE_MESSAGE = 'That code is invalid, expired or used up';

export const VIEWER_INVITES_OFF_REDEEM_MESSAGE = 'Viewer invites are turned off for this team, so that code can no longer be used.';

/**
 * redeem_invite raises 22023 for every code that cannot be used, and 55000 "viewer invites are
 * turned off" for a viewer-issued code whose team has switched them off.
 */
export function redeemErrorMessage(error: ErrorLike): string {
  if (errorCode(error) === '22023') return INVALID_CODE_MESSAGE;
  const message = error && typeof error.message === 'string' ? error.message : '';
  if (errorCode(error) === '55000' && message.startsWith('viewer invites are turned off')) {
    return VIEWER_INVITES_OFF_REDEEM_MESSAGE;
  }
  return friendlyText(error) ?? 'Could not join the league.';
}

export const UNKNOWN_TIMEZONE_MESSAGE =
  'That timezone was not recognised. Pick one from the list or enter a name like America/Chicago.';

export function createLeagueErrorMessage(error: ErrorLike): string {
  const message = error && typeof error.message === 'string' ? error.message : '';
  if (errorCode(error) === '22023' && message.startsWith('unknown timezone')) {
    return UNKNOWN_TIMEZONE_MESSAGE;
  }
  if (errorCode(error) === '42501') return "You don't have permission to do that.";
  return friendlyText(error) ?? 'Could not create the league.';
}

/** Friendly text for a failed organization creation (`create_organization`, onboarding's `create_organization_with_league`). */
export function createOrganizationErrorMessage(error: ErrorLike): string {
  const message = error && typeof error.message === 'string' ? error.message : '';
  if (errorCode(error) === '22023') {
    if (message.startsWith('unknown timezone')) return UNKNOWN_TIMEZONE_MESSAGE;
    if (message.startsWith('organization name')) {
      return `Organization names must be 1 to ${MAX_ORGANIZATION_NAME_LENGTH} characters.`;
    }
    if (message.startsWith('league name')) {
      return `League names must be 1 to ${MAX_LEAGUE_NAME_LENGTH} characters.`;
    }
  }
  return friendlyText(error) ?? 'Could not create the organization.';
}

/**
 * Shown when a league was created or joined but the memberships could not be reloaded, so it
 * cannot be opened yet. Trying again only reloads; it never creates or redeems a second time.
 */
export const LEAGUE_RELOAD_FAILED_MESSAGE =
  'You are in the league, but your leagues could not be reloaded. Check your connection and try again.';

/**
 * What `redeem_invite` returns. An organization invite has no league (`leagueId` null); a league
 * or team invite carries its league and that league's organization.
 */
export type RedeemResult = {
  organizationId: string | null;
  leagueId: string | null;
  teamId: string | null;
  role: string | null;
};

/** Reads the jsonb returned by redeem_invite. */
export function parseRedeemResult(json: unknown): RedeemResult {
  const value = json as {
    organization_id?: unknown;
    league_id?: unknown;
    team_id?: unknown;
    role?: unknown;
  } | null;
  const leagueId = typeof value?.league_id === 'string' ? value.league_id : null;
  const organizationId = typeof value?.organization_id === 'string' ? value.organization_id : null;
  if (!value || (leagueId === null && organizationId === null)) {
    throw new Error('Unexpected response from the server.');
  }
  return {
    organizationId,
    leagueId,
    teamId: typeof value.team_id === 'string' ? value.team_id : null,
    role: typeof value.role === 'string' ? value.role : null,
  };
}
