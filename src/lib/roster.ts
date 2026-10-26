/**
 * Pure helpers for players and per-season rosters: the positions, form checks (the same rules
 * the database enforces in 20261025000600_player_roster_checks.sql), who may edit a roster entry
 * or a player (the client mirror of the roster policies and triggers), the player directory's
 * search, the add-to-roster candidates, a player's roster history, and friendly error text.
 */
import { NOT_ALLOWED_MESSAGE, NOT_FOUND_MESSAGE } from '@/lib/league-settings';
import type { Permissions } from '@/lib/permissions';
import { FriendlyError } from '@/lib/friendly-error';
import { isIsoDate, sortSeasons, type SeasonRow } from '@/lib/seasons';

/** The positions `roster_entries_primary_position_check` allows, in scorebook order. */
export const POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH', 'EH'] as const;
export type Position = (typeof POSITIONS)[number];
export type Bats = 'L' | 'R' | 'S';
export type Throws = 'L' | 'R';
export const BATS: readonly Bats[] = ['L', 'R', 'S'];
export const THROWS: readonly Throws[] = ['L', 'R'];

export const MAX_PLAYER_NAME_LENGTH = 40;
export const MAX_JERSEY_DIGITS = 3;

export const FIRST_NAME_MESSAGE = `Enter a first name of 1 to ${MAX_PLAYER_NAME_LENGTH} characters.`;
export const LAST_NAME_MESSAGE = `Enter a last name of 1 to ${MAX_PLAYER_NAME_LENGTH} characters.`;
export const BIRTHDATE_MESSAGE = 'Enter the birthdate as YYYY-MM-DD, for example 2014-05-09, or leave it blank.';
export const JERSEY_MESSAGE = `Use up to ${MAX_JERSEY_DIGITS} digits, or leave it blank.`;
export const POSITION_MESSAGE = 'Pick a position from the list.';
export const INVALID_DETAILS_MESSAGE = "Those details aren't valid.";
export const POACH_MESSAGE =
  'That player is already active on another team this season. Only league staff can roster them on a second team.';
export const PAST_SEASON_MESSAGE = 'Only league staff can change rosters outside the current season.';
export const ARCHIVED_SEASON_MESSAGE = 'This season is archived. A league admin must unarchive it first.';
export const ALREADY_ON_ROSTER_MESSAGE = "That player is already on this team's roster for the season.";
export const SEASON_CHANGED_MESSAGE =
  'The current season changed since this screen opened. Check the season shown and try again.';

export { FriendlyError };

/**
 * `useCreatePlayer` saved the player but could not put them on the roster, and could not take the
 * player back out either (a manager never can). Saving again would create a second player, so the
 * form must not offer it.
 */
export class PlayerNotRosteredError extends FriendlyError {
  constructor(
    message: string,
    readonly playerId: string
  ) {
    super(message);
  }
}

/** Length in Unicode code points, as Postgres `char_length` counts (not UTF-16 units). */
export const codePointLength = (text: string): number => [...text].length;

const JERSEY = /^[0-9]{1,3}$/;

const isPosition = (value: string): value is Position => (POSITIONS as readonly string[]).includes(value);

export type PlayerInput = {
  firstName: string;
  lastName: string;
  /** `YYYY-MM-DD`; blank or absent means none. */
  birthdate?: string | null;
  bats?: Bats | null;
  throws?: Throws | null;
};

/** The `players` columns a valid form saves: names trimmed, a blank birthdate as null. */
export type PlayerValues = {
  first_name: string;
  last_name: string;
  birthdate: string | null;
  bats: Bats | null;
  throws: Throws | null;
};

export type PlayerInputErrors = Partial<Record<'firstName' | 'lastName' | 'birthdate', string>>;

/**
 * Checks a player: first and last name 1–40 code points after trimming (the database's
 * `char_length`); birthdate a real `YYYY-MM-DD` or blank. The trimmed names are what is saved.
 */
export function validatePlayerInput(
  input: PlayerInput
): { values: PlayerValues; errors?: undefined } | { errors: PlayerInputErrors; values?: undefined } {
  const errors: PlayerInputErrors = {};
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const birthdate = input.birthdate?.trim() ?? '';
  const nameOk = (name: string) => name.length > 0 && codePointLength(name) <= MAX_PLAYER_NAME_LENGTH;
  if (!nameOk(firstName)) errors.firstName = FIRST_NAME_MESSAGE;
  if (!nameOk(lastName)) errors.lastName = LAST_NAME_MESSAGE;
  if (birthdate && !isIsoDate(birthdate)) errors.birthdate = BIRTHDATE_MESSAGE;
  if (Object.keys(errors).length > 0) return { errors };
  return {
    values: {
      first_name: firstName,
      last_name: lastName,
      birthdate: birthdate || null,
      bats: input.bats ?? null,
      throws: input.throws ?? null,
    },
  };
}

export type RosterEntryInput = { jerseyNumber?: string | null; primaryPosition?: string | null };
export type RosterEntryValues = { jersey_number: string | null; primary_position: Position | null };
export type RosterEntryErrors = Partial<Record<'jerseyNumber' | 'primaryPosition', string>>;

/**
 * Checks a roster entry: jersey 1–3 digits after trimming, kept as text so "00" and "0" stay
 * different (blank is none); position one of `POSITIONS` or none.
 */
export function validateRosterEntry(
  input: RosterEntryInput
): { values: RosterEntryValues; errors?: undefined } | { errors: RosterEntryErrors; values?: undefined } {
  const errors: RosterEntryErrors = {};
  const jersey = input.jerseyNumber?.trim() ?? '';
  if (jersey && !JERSEY.test(jersey)) errors.jerseyNumber = JERSEY_MESSAGE;
  const position = input.primaryPosition ?? null;
  if (position !== null && !isPosition(position)) errors.primaryPosition = POSITION_MESSAGE;
  if (Object.keys(errors).length > 0) return { errors };
  return {
    values: {
      jersey_number: jersey || null,
      primary_position: position !== null && isPosition(position) ? position : null,
    },
  };
}

/** Where an entry is and whether it is active: what `canEditPlayer` needs. */
export type RosterEntrySpot = { teamId: string; seasonId: string; active: boolean };

/** What `canEditRosterEntry` needs to know about an entry. */
export type RosterEntryRef = RosterEntrySpot & {
  /** The player has a live, active entry on another team in the same season. */
  activeElsewhere: boolean;
};

export type RosterEntryRights = {
  /** Change the jersey and position, or deactivate the entry. */
  edit: boolean;
  /** Turn the entry active (for an entry that is already active, the same as `edit`). */
  activate: boolean;
  /** Edit the player's own details (names, bats, throws, birthdate). */
  editPlayer: boolean;
};

type RosterPerms = Pick<Permissions, 'canManageLeague' | 'canManageRoster'>;

const NO_RIGHTS: RosterEntryRights = { edit: false, activate: false, editPlayer: false };
const ALL_RIGHTS: RosterEntryRights = { edit: true, activate: true, editPlayer: true };

/**
 * What the signed-in user may do with one roster entry. The client mirror of the database rules,
 * so the UI never offers what the database refuses:
 *
 * - `roster_entries_update` (20261023000200_role_based_access.sql):
 *   `using (private.is_team_manager(team_id)) with check (private.is_team_manager(team_id))`.
 *   `is_team_manager` is the team's `manager` role or league staff, which `canManageRoster`
 *   mirrors. A team admin or viewer gets 0 rows.
 * - `roster_entries_no_poach` (20261024000100_phase2_db.sql), for a team manager who is not
 *   league staff: "if not exists (... s.id = new.season_id and s.is_current) or (tg_op = 'UPDATE'
 *   and not exists (... s.id = old.season_id and s.is_current)) then raise ... 'only league staff
 *   may change rosters outside the current season'". So nothing outside the current season
 *   (archived seasons are never current). An UPDATE "where old.deleted_at is null and (old.active
 *   or not new.active)" with the same team, season and player returns early, so editing an entry
 *   and deactivating it are never re-checked; going from inactive to active is, and is refused
 *   when "r.team_id <> new.team_id ... and r.active" exists for the player that season.
 * - `players_update` (20261023000200_role_based_access.sql): `using (private.can_edit_player(id))`,
 *   where `can_edit_player` (20261024000100_phase2_db.sql) is league staff, or "exists (select 1
 *   from public.roster_entries r join public.seasons s on s.id = r.season_id and s.is_current
 *   where r.player_id = p_player and r.deleted_at is null and r.active and
 *   private.is_team_manager(r.team_id))".
 *
 * League staff are never checked by `roster_entries_no_poach`, and `archived_season_guard` fires
 * only on an insert or a season change, so staff may edit any entry, archived seasons included.
 * `currentSeasonId` is null when the league has no current season.
 */
export function canEditRosterEntry(
  perms: RosterPerms,
  entry: RosterEntryRef,
  currentSeasonId: string | null
): RosterEntryRights {
  if (perms.canManageLeague) return ALL_RIGHTS;
  if (!managesInCurrentSeason(perms, entry, currentSeasonId)) return NO_RIGHTS;
  return { edit: true, activate: entry.active || !entry.activeElsewhere, editPlayer: entry.active };
}

/** A non-staff manager's rights: their own team (`is_team_manager`), current season only. */
function managesInCurrentSeason(
  perms: RosterPerms,
  entry: RosterEntrySpot,
  currentSeasonId: string | null
): boolean {
  return perms.canManageRoster(entry.teamId) && currentSeasonId !== null && entry.seasonId === currentSeasonId;
}

/**
 * Whether the signed-in user may edit a player's details: league staff, or the manager of a team
 * the player is active on in the current season (`private.can_edit_player`). `entries` are the
 * player's live roster entries.
 */
export function canEditPlayer(
  perms: RosterPerms,
  entries: readonly RosterEntrySpot[],
  currentSeasonId: string | null
): boolean {
  // The same rule as canEditRosterEntry's editPlayer: an active entry the user manages this season.
  return perms.canManageLeague || entries.some((e) => e.active && managesInCurrentSeason(perms, e, currentSeasonId));
}

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

const CHECK_MESSAGES: [constraint: string, message: string][] = [
  ['players_first_name_length', FIRST_NAME_MESSAGE],
  ['players_last_name_length', LAST_NAME_MESSAGE],
  ['roster_entries_jersey_number_format', JERSEY_MESSAGE],
  ['roster_entries_primary_position_check', POSITION_MESSAGE],
];

/**
 * Friendly text for a failed player or roster read or write. A `23514` gets the message of the
 * CHECK that refused; the no-poach and current-season refusals (`42501`, told apart by the
 * trigger's wording) and an archived season (`55000`) get their own lines; a second live entry
 * for the same player (`23505`) says so. Other database codes get `fallback`, so no raw database
 * text is shown. An error without a code shows its message only when it was written for people
 * (a `FriendlyError`, such as the hooks' own checks and `requireSeasonScope`'s no-league and
 * no-season errors); anything else (a network
 * failure, a bug) gets `fallback` too.
 */
export function rosterErrorMessage(error: unknown, fallback: string): string {
  const e = error as ErrorLike;
  const code = e && typeof e.code === 'string' ? e.code : null;
  const message = e && typeof e.message === 'string' ? e.message : '';
  switch (code) {
    case null:
      return error instanceof FriendlyError && message ? message : fallback;
    case '23514':
      return CHECK_MESSAGES.find(([name]) => message.includes(name))?.[1] ?? INVALID_DETAILS_MESSAGE;
    case '42501':
      if (message.includes('already active on another team')) return POACH_MESSAGE;
      if (message.includes('outside the current season')) return PAST_SEASON_MESSAGE;
      return NOT_ALLOWED_MESSAGE;
    case '55000':
      return ARCHIVED_SEASON_MESSAGE;
    case '23505':
      return ALREADY_ON_ROSTER_MESSAGE;
    case 'P0002':
      return NOT_FOUND_MESSAGE;
    case '22001':
    case '22007':
    case '22008':
    case '22023':
      return INVALID_DETAILS_MESSAGE;
    default:
      return fallback;
  }
}

export const ALREADY_ON_TEAM_MESSAGE = "They're already on that team.";
export const TRANSFER_SEASON_ARCHIVED_MESSAGE = 'That season is archived.';
export const TRANSFER_NOT_ALLOWED_MESSAGE = 'Only league staff can transfer players.';
export const TRANSFER_TEAM_DELETED_MESSAGE = 'That team has been deleted. Pick another team.';
export const TRANSFER_PLAYER_GONE_MESSAGE = 'This player is no longer in the league.';
export const TRANSFER_FOREIGN_SEASON_MESSAGE = "That season isn't in this league.";

/**
 * Friendly text for a failed `transfer_player`. The RPC raises `22023` for four different reasons,
 * told apart by its wording, each with its own line (only "already active on that team" says the
 * player is already there); `55000` is an archived season and `42501` a caller who is not league
 * staff. Anything else (the jersey and position CHECKs, a network failure) is `rosterErrorMessage`.
 */
export function transferErrorMessage(error: unknown, fallback: string): string {
  const e = error as ErrorLike;
  const code = e && typeof e.code === 'string' ? e.code : null;
  const message = e && typeof e.message === 'string' ? e.message : '';
  if (code === '42501') return TRANSFER_NOT_ALLOWED_MESSAGE;
  if (code === '55000') return TRANSFER_SEASON_ARCHIVED_MESSAGE;
  if (code === '22023') {
    if (message.includes('already active on that team')) return ALREADY_ON_TEAM_MESSAGE;
    if (message.includes('is deleted')) return TRANSFER_TEAM_DELETED_MESSAGE;
    if (message.includes('not a live player')) return TRANSFER_PLAYER_GONE_MESSAGE;
    if (message.includes('is not in this league')) return TRANSFER_FOREIGN_SEASON_MESSAGE;
  }
  return rosterErrorMessage(error, fallback);
}

/**
 * The teams a player can be transferred to: the live ones other than the team(s) they leave. A
 * player staff rostered on two teams is active on both, and the transfer ends both entries.
 * `deletedAt` is optional because `useTeams` only loads live teams.
 */
export function transferTargets<T extends { id: string; deletedAt?: string | null }>(
  teams: readonly T[],
  fromTeamId: string | readonly string[]
): T[] {
  const leaving = typeof fromTeamId === 'string' ? [fromTeamId] : fromTeamId;
  return teams.filter((t) => !t.deletedAt && !leaving.includes(t.id));
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "Hawk's", but "Tigers'" for a name that ends in s. */
const possessive = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

/** The question the transfer screen asks before it moves a player. */
export function transferConfirmation(input: {
  playerName: string;
  /** The teams the player is active on in the season. */
  fromTeams: readonly string[];
  toTeam: string;
  seasonName: string;
}): string {
  const { playerName, fromTeams, toTeam, seasonName } = input;
  const leaves =
    fromTeams.length === 1
      ? `They leave ${possessive(fromTeams[0])} active roster now.`
      : `They leave the active rosters of ${joinNames(fromTeams)} now.`;
  return `Move ${playerName} from ${joinNames(fromTeams)} to ${toTeam} for ${seasonName}? ${leaves} Games already started are not changed.`;
}

/** A player's live entry in the league's current season. */
export type CurrentTeam = { teamId: string; teamName: string; jerseyNumber: string | null; active: boolean };

/** A live player of the league, with their live entries in the current season. */
export type LeaguePlayer = {
  id: string;
  firstName: string;
  lastName: string;
  bats: Bats | null;
  throws: Throws | null;
  birthdate: string | null;
  currentTeams: CurrentTeam[];
};

export const UNROSTERED_LABEL = 'Unrostered this season';

/** The directory's line for a player's season: "Tigers #7", "Bears (inactive)", or `UNROSTERED_LABEL`. */
export function currentTeamsLabel(player: LeaguePlayer): string {
  if (player.currentTeams.length === 0) return UNROSTERED_LABEL;
  return player.currentTeams
    .map((t) =>
      t.active ? `${t.teamName}${t.jerseyNumber ? ` #${t.jerseyNumber}` : ''}` : `${t.teamName} (inactive)`
    )
    .join(', ');
}

/** "Bats R · Throws L · Born 2014-05-09", leaving out what is unknown; '' when nothing is. */
export function playerFactsLabel(player: Pick<LeaguePlayer, 'bats' | 'throws' | 'birthdate'>): string {
  return [
    player.bats ? `Bats ${player.bats}` : null,
    player.throws ? `Throws ${player.throws}` : null,
    player.birthdate ? `Born ${player.birthdate}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "Tigers · #7 · SS · Inactive": one line of a player's roster history. */
export function historyEntryLabel(entry: PlayerHistoryEntry): string {
  return [
    entry.teamName,
    entry.jerseyNumber ? `#${entry.jerseyNumber}` : null,
    entry.primaryPosition,
    entry.active ? null : 'Inactive',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Not active on any team in the current season (an inactive entry does not count). */
export function isUnrostered(player: LeaguePlayer): boolean {
  return !player.currentTeams.some((t) => t.active);
}

/**
 * The directory's search: every word of `query` must appear in "first last", ignoring case. With
 * `unrosteredOnly`, only players `isUnrostered`. Keeps the order given.
 */
export function filterPlayers(
  players: readonly LeaguePlayer[],
  query: string,
  unrosteredOnly: boolean
): LeaguePlayer[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return players.filter((p) => {
    if (unrosteredOnly && !isUnrostered(p)) return false;
    const name = `${p.firstName} ${p.lastName}`.toLowerCase();
    return words.every((w) => name.includes(w));
  });
}

/**
 * The players who can be added to `teamId`'s current-season roster: not already on it (a live
 * entry, active or not, blocks a second one: `roster_entries_unique_active`), and, unless the
 * caller is league staff, not active on another team this season (`roster_entries_no_poach`).
 */
export function addToRosterCandidates(
  players: readonly LeaguePlayer[],
  teamId: string,
  isLeagueStaff: boolean
): LeaguePlayer[] {
  return players.filter(
    (p) =>
      !p.currentTeams.some((t) => t.teamId === teamId) &&
      (isLeagueStaff || !p.currentTeams.some((t) => t.active))
  );
}

/** One of a player's live roster entries, with its team and season. */
export type PlayerHistoryEntry = {
  entryId: string;
  teamId: string;
  teamName: string;
  seasonId: string;
  seasonName: string;
  seasonStartsOn: string | null;
  isCurrent: boolean;
  archived: boolean;
  jerseyNumber: string | null;
  primaryPosition: string | null;
  active: boolean;
};

export type SeasonHistory = {
  seasonId: string;
  seasonName: string;
  isCurrent: boolean;
  archived: boolean;
  entries: PlayerHistoryEntry[];
};

/**
 * A player's roster history grouped by season, in the Seasons screen's order (`sortSeasons`:
 * current, then other live seasons, then archived; latest first). Within a season, active
 * entries first, then by team name.
 */
export function historyBySeason(entries: readonly PlayerHistoryEntry[]): SeasonHistory[] {
  const bySeason = new Map<string, PlayerHistoryEntry[]>();
  for (const e of entries) bySeason.set(e.seasonId, [...(bySeason.get(e.seasonId) ?? []), e]);
  const seasons: SeasonRow[] = [...bySeason.values()].map(([e]) => ({
    id: e.seasonId,
    name: e.seasonName,
    startsOn: e.seasonStartsOn,
    endsOn: null,
    isCurrent: e.isCurrent,
    archivedAt: e.archived ? 'archived' : null,
  }));
  return sortSeasons(seasons).map((s) => ({
    seasonId: s.id,
    seasonName: s.name,
    isCurrent: s.isCurrent,
    archived: s.archivedAt !== null,
    entries: [...(bySeason.get(s.id) ?? [])].sort(
      (a, b) => Number(b.active) - Number(a.active) || a.teamName.localeCompare(b.teamName)
    ),
  }));
}
