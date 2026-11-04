/** Pure helpers for the Settings stack: labels, which sections to show, errors, validation. */
import { EMAIL_PATTERN } from '@/lib/auth-validation';
import { FriendlyError } from '@/lib/friendly-error';
import { MAX_LEAGUE_NAME_LENGTH, UNKNOWN_TIMEZONE_MESSAGE } from '@/lib/league-onboarding';
import type { LeagueMembership, LeagueRole } from '@/lib/memberships';
import type { Permissions } from '@/lib/permissions';

const ROLE_LABELS: Record<LeagueRole, string> = {
  owner: 'Owner',
  scorer: 'Scorer',
  viewer: 'Viewer',
};

/** A role's display name; an unknown role string is shown as it is. */
export function roleLabel(role: LeagueRole | (string & {})): string {
  return (ROLE_LABELS as Record<string, string>)[role] ?? role;
}

/** "Original owner", "Owner", "Scorer", "Viewer" or "Super admin": the caller's role in a league. */
export function membershipRoleSummary(
  league: Pick<LeagueMembership, 'role' | 'isOriginalOwner'>,
  isSuperAdmin: boolean
): string {
  if (league.isOriginalOwner) return 'Original owner';
  if (league.role) return roleLabel(league.role);
  return isSuperAdmin ? 'Super admin' : 'Member';
}

export type SettingsSections = {
  league: boolean;
  seasons: boolean;
  rules: boolean;
  members: boolean;
  invites: boolean;
};

/** No league is active: nothing league-specific to show. */
export const NO_SETTINGS_SECTIONS: SettingsSections = {
  league: false,
  seasons: false,
  rules: false,
  members: false,
  invites: false,
};

/**
 * Every section is open to every member of the league: owners (`canManageLeague`) edit League
 * settings, Seasons and Rules, everyone else sees them read-only. Members is the directory
 * every member can read (owners change roles). Invites is open to everyone who can issue at
 * least one role, which is every member (the ladder: you invite at your own level or below).
 */
export function settingsSections(perms: Pick<Permissions, 'issuableRoles'>): SettingsSections {
  return {
    league: true,
    seasons: true,
    rules: true,
    members: true,
    invites: perms.issuableRoles.length > 0,
  };
}

export const NOT_ALLOWED_MESSAGE = "You don't have permission to do that.";
export const NOT_FOUND_MESSAGE = 'That no longer exists. Refresh and try again.';
export const ORIGINAL_OWNER_MESSAGE =
  "The league's original owner can't be demoted, removed or leave.";

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

/**
 * Friendly text for an RPC / PostgREST error from the Settings screens: `55000` "original owner:
 * …" (`set_league_role` / `remove_league_member`, pinned in `41_simple_roles_test.sql`),
 * `42501` not allowed, `P0002` gone. Any other error shows its message only when it is a
 * `FriendlyError` (the hooks' own checks); everything else, another `55000`, a network failure
 * (postgrest-js reports one as code `''`) or an unmapped database refusal included, gets
 * `fallback`, so raw technical text never reaches a screen.
 */
export function adminErrorMessage(error: unknown, fallback: string): string {
  const e = error as ErrorLike;
  const code = e && typeof e.code === 'string' ? e.code : null;
  const message = e && typeof e.message === 'string' ? e.message : '';
  if (code === '55000' && message.startsWith('original owner')) return ORIGINAL_OWNER_MESSAGE;
  if (code === '42501') return NOT_ALLOWED_MESSAGE;
  if (code === 'P0002') return NOT_FOUND_MESSAGE;
  return error instanceof FriendlyError && error.message ? error.message : fallback;
}

/**
 * Friendly text for a failed League settings save. `leagues_settings_guard` refuses with 22023
 * and server wording ("unknown timezone: …", "league name must be …"); `useUpdateLeague`'s own
 * checks also use 22023 but are `FriendlyError`s, so their text is shown as it is.
 */
export function leagueSettingsErrorMessage(error: unknown): string {
  const e = error as ErrorLike;
  if (e && e.code === '22023' && typeof e.message === 'string') {
    if (e.message.startsWith('unknown timezone')) return UNKNOWN_TIMEZONE_MESSAGE;
    if (e.message.startsWith('league name')) {
      return `League names must be 1 to ${MAX_LEAGUE_NAME_LENGTH} characters.`;
    }
  }
  return adminErrorMessage(error, 'Could not save the league.');
}

export const MAX_DISPLAY_NAME_LENGTH = 60;

/** update_my_profile trims and needs 1 to 60 characters. */
export function validateDisplayName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter a display name.';
  if (trimmed.length > MAX_DISPLAY_NAME_LENGTH) {
    return `Display names can be at most ${MAX_DISPLAY_NAME_LENGTH} characters.`;
  }
  return null;
}


