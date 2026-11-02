/** Pure helpers for the Settings stack: labels, which sections to show, errors, validation. */
import { EMAIL_PATTERN } from '@/lib/auth-validation';
import { FriendlyError } from '@/lib/friendly-error';
import { MAX_LEAGUE_NAME_LENGTH, UNKNOWN_TIMEZONE_MESSAGE } from '@/lib/league-onboarding';
import type { LeagueMembership, LeagueRole, TeamRole } from '@/lib/memberships';
import type { Permissions } from '@/lib/permissions';

const ROLE_LABELS: Record<LeagueRole | TeamRole, string> = {
  commissioner: 'Commissioner',
  league_admin: 'League admin',
  manager: 'Manager',
  team_admin: 'Team admin',
  viewer: 'Viewer',
};

/** A role's display name; an unknown role string is shown as it is. */
export function roleLabel(role: LeagueRole | TeamRole | (string & {})): string {
  return (ROLE_LABELS as Record<string, string>)[role] ?? role;
}

/** "Commissioner", "Viewer · Manager, Tigers", "Super admin": the caller's roles in a league. */
export function membershipRoleSummary(league: LeagueMembership, isSuperAdmin: boolean): string {
  const parts = [
    ...(league.effectiveRole ? [roleLabel(league.effectiveRole)] : []),
    ...league.teams.map((t) => `${roleLabel(t.role)}, ${t.name}`),
  ];
  if (parts.length > 0) return parts.join(' · ');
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
 * League settings, Seasons and Rules are open to every member of the league: league staff
 * (`canManageLeague`) edit them, everyone else sees them read-only. Members and Invites are for
 * whoever can invite someone: league staff, or the manager of one of the caller's teams (who
 * sees and invites for that team only), and for a team's admins and viewers, who may invite
 * viewers to their team (the screen explains the caps and hides the form while the team's
 * switch is off). Billing is the organization's: see the Organization screen.
 */
export function settingsSections(perms: Permissions, league: LeagueMembership): SettingsSections {
  const invitesForATeam = league.teams.some((t) =>
    perms.canInviteTo({ kind: 'team', teamId: t.id, role: 'team_admin' })
  );
  const staffOrManager = perms.canManageLeague || invitesForATeam;
  const invitesViewers = league.teams.some((t) =>
    perms.canInviteTo({ kind: 'team', teamId: t.id, role: 'viewer' })
  );
  return {
    league: true,
    seasons: true,
    rules: true,
    members: staffOrManager,
    invites: staffOrManager || invitesViewers,
  };
}

export const LAST_OWNER_MESSAGE = 'An organization must keep at least one owner.';
export const NOT_ALLOWED_MESSAGE = "You don't have permission to do that.";
export const NOT_FOUND_MESSAGE = 'That no longer exists. Refresh and try again.';
export const VIEWER_INVITES_OFF_MESSAGE = 'Viewer invites are turned off for this team.';

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

/**
 * Friendly text for an RPC / PostgREST error from the Settings screens: `55000` "last owner: …"
 * (`set_organization_role` / `remove_organization_member`, the phrase pinned in
 * `37_org_rpcs_test.sql`), `55000` "viewer invites are turned off …" (`create_invite` and
 * `redeem_invite`, pinned in `38_invite_ladder_test.sql`), `42501` not allowed, `P0002` gone. Any other error shows its message
 * only when it is a `FriendlyError` (the hooks' own checks); everything else, another `55000`, a
 * network failure (postgrest-js reports one as code `''`) or an unmapped database refusal
 * included, gets `fallback`, so raw technical text never reaches a screen.
 */
export function adminErrorMessage(error: unknown, fallback: string): string {
  const e = error as ErrorLike;
  const code = e && typeof e.code === 'string' ? e.code : null;
  const message = e && typeof e.message === 'string' ? e.message : '';
  if (code === '55000' && message.startsWith('last owner')) return LAST_OWNER_MESSAGE;
  if (code === '55000' && message.startsWith('viewer invites are turned off')) {
    return VIEWER_INVITES_OFF_MESSAGE;
  }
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

export type AccountForm = { contactName: string; email: string; notes: string };
export type AccountValues = {
  billing_contact_name: string | null;
  billing_email: string | null;
  notes: string | null;
};


/** The account billing fields to save (organization_accounts since Phase 8): trimmed, blanks as null. */
export function normalizeAccountForm(
  form: AccountForm
): { values: AccountValues } | { error: string } {
  const blankToNull = (s: string) => s.trim() || null;
  const email = blankToNull(form.email);
  if (email !== null && !EMAIL_PATTERN.test(email)) {
    return { error: 'Enter a valid billing email, or leave it blank.' };
  }
  return {
    values: {
      billing_contact_name: blankToNull(form.contactName),
      billing_email: email,
      notes: blankToNull(form.notes),
    },
  };
}
