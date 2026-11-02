import { NOT_ALLOWED_MESSAGE, NOT_FOUND_MESSAGE } from '@/lib/league-settings';
import type { LeagueMembership } from '@/lib/memberships';
import { makeLeague } from '@/test/personas';
import { computePermissions } from '@/lib/permissions';
import { FriendlyError } from '@/lib/friendly-error';
import {
  addToRosterCandidates,
  ALREADY_ON_ROSTER_MESSAGE,
  ARCHIVED_SEASON_MESSAGE,
  BIRTHDATE_MESSAGE,
  canEditPlayer,
  canEditRosterEntry,
  codePointLength,
  currentTeamsLabel,
  filterPlayers,
  historyEntryLabel,
  joinNames,
  playerFactsLabel,
  UNROSTERED_LABEL,
  ALREADY_ON_TEAM_MESSAGE,
  FIRST_NAME_MESSAGE,
  historyBySeason,
  INVALID_DETAILS_MESSAGE,
  isUnrostered,
  JERSEY_MESSAGE,
  LAST_NAME_MESSAGE,
  PAST_SEASON_MESSAGE,
  POACH_MESSAGE,
  POSITION_MESSAGE,
  PlayerNotRosteredError,
  POSITIONS,
  rosterErrorMessage,
  transferConfirmation,
  transferErrorMessage,
  transferTargets,
  TRANSFER_NOT_ALLOWED_MESSAGE,
  TRANSFER_SEASON_ARCHIVED_MESSAGE,
  validatePlayerInput,
  validateRosterEntry,
  type LeaguePlayer,
  type PlayerHistoryEntry,
  type RosterEntryRef,
} from '@/lib/roster';

// computePermissions is pure; its module also exports the hook, which imports the league context.
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const OWN = 'team-own';
const OTHER = 'team-other';
const CURRENT = 'season-current';
const PAST = 'season-past';

const league = (role: LeagueMembership['role'], teams: LeagueMembership['teams'] = []) =>
  computePermissions(makeLeague({ id: 'L', name: 'League', role, teams }), null, false);

const PERMS = {
  superAdmin: computePermissions(makeLeague({ id: 'L', name: 'League', role: null, teams: [] }), null, true),
  commissioner: league('commissioner'),
  leagueAdmin: league('league_admin'),
  ownManager: league(null, [{ id: OWN, name: 'Own', role: 'manager' }]),
  otherManager: league(null, [{ id: OTHER, name: 'Other', role: 'manager' }]),
  ownTeamAdmin: league(null, [{ id: OWN, name: 'Own', role: 'team_admin' }]),
  viewer: league('viewer'),
};

const entry = (patch: Partial<RosterEntryRef> = {}): RosterEntryRef => ({
  teamId: OWN,
  seasonId: CURRENT,
  active: true,
  activeElsewhere: false,
  ...patch,
});

const NONE = { edit: false, activate: false, editPlayer: false };
const ALL = { edit: true, activate: true, editPlayer: true };

describe('validatePlayerInput', () => {
  it('trims the names and stores blanks as null', () => {
    expect(validatePlayerInput({ firstName: '  Ann ', lastName: ' Lee  ', birthdate: ' ' })).toEqual({
      values: { first_name: 'Ann', last_name: 'Lee', birthdate: null, bats: null, throws: null },
    });
  });

  it('keeps bats, throws and a real YYYY-MM-DD birthdate', () => {
    expect(
      validatePlayerInput({ firstName: 'Ann', lastName: 'Lee', birthdate: '2014-02-28', bats: 'S', throws: 'L' })
    ).toEqual({
      values: { first_name: 'Ann', last_name: 'Lee', birthdate: '2014-02-28', bats: 'S', throws: 'L' },
    });
  });

  it('counts name length in code points, as char_length does', () => {
    const astral = '𝒜'; // one code point, two UTF-16 units
    expect(codePointLength(astral.repeat(40))).toBe(40);
    expect(astral.repeat(40).length).toBe(80);
    expect(validatePlayerInput({ firstName: astral.repeat(40), lastName: 'Lee' }).values?.first_name).toBe(
      astral.repeat(40)
    );
    expect(validatePlayerInput({ firstName: astral.repeat(41), lastName: 'Lee' }).errors).toEqual({
      firstName: FIRST_NAME_MESSAGE,
    });
  });

  it('needs name parts of 1 to 40 characters after trimming', () => {
    expect(validatePlayerInput({ firstName: ' ', lastName: '' }).errors).toEqual({
      firstName: FIRST_NAME_MESSAGE,
      lastName: LAST_NAME_MESSAGE,
    });
    expect(validatePlayerInput({ firstName: 'x'.repeat(41), lastName: 'Lee' }).errors).toEqual({
      firstName: FIRST_NAME_MESSAGE,
    });
    expect(validatePlayerInput({ firstName: 'x'.repeat(40), lastName: ` ${'y'.repeat(40)} ` }).values).toMatchObject({
      first_name: 'x'.repeat(40),
      last_name: 'y'.repeat(40),
    });
  });

  it.each(['2014-2-28', '28/02/2014', '2014-02-30', '2014-13-01', 'soon'])(
    'refuses the birthdate %s',
    (birthdate) => {
      expect(validatePlayerInput({ firstName: 'Ann', lastName: 'Lee', birthdate }).errors).toEqual({
        birthdate: BIRTHDATE_MESSAGE,
      });
    }
  );
});

describe('validateRosterEntry', () => {
  it('stores a blank jersey and no position as null', () => {
    expect(validateRosterEntry({ jerseyNumber: '  ', primaryPosition: null })).toEqual({
      values: { jersey_number: null, primary_position: null },
    });
    expect(validateRosterEntry({})).toEqual({ values: { jersey_number: null, primary_position: null } });
  });

  it('keeps 1 to 3 digits as text, so "00" stays distinct from "0"', () => {
    expect(validateRosterEntry({ jerseyNumber: ' 00 ' }).values?.jersey_number).toBe('00');
    expect(validateRosterEntry({ jerseyNumber: '0' }).values?.jersey_number).toBe('0');
    expect(validateRosterEntry({ jerseyNumber: '999' }).values?.jersey_number).toBe('999');
  });

  it.each(['1234', 'A', '-1', '1 2', '7.'])('refuses the jersey %s', (jerseyNumber) => {
    expect(validateRosterEntry({ jerseyNumber }).errors).toEqual({ jerseyNumber: JERSEY_MESSAGE });
  });

  it('accepts every position in POSITIONS and nothing else', () => {
    for (const position of POSITIONS) {
      expect(validateRosterEntry({ primaryPosition: position }).values?.primary_position).toBe(position);
    }
    expect(validateRosterEntry({ primaryPosition: 'ss' }).errors).toEqual({ primaryPosition: POSITION_MESSAGE });
    expect(validateRosterEntry({ primaryPosition: 'XX' }).errors).toEqual({ primaryPosition: POSITION_MESSAGE });
  });
});

describe('canEditRosterEntry (mirrors roster_entries_update + roster_entries_no_poach + players_update)', () => {
  it.each(['superAdmin', 'commissioner', 'leagueAdmin'] as const)(
    'lets a %s do everything, in any season, on any team',
    (persona) => {
      const perms = PERMS[persona];
      expect(canEditRosterEntry(perms, entry(), CURRENT)).toEqual(ALL);
      expect(canEditRosterEntry(perms, entry({ teamId: OTHER, seasonId: PAST }), CURRENT)).toEqual(ALL);
      // No poach check for staff, and can_edit_player covers every player of the league.
      expect(canEditRosterEntry(perms, entry({ active: false, activeElsewhere: true }), CURRENT)).toEqual(ALL);
      expect(canEditRosterEntry(perms, entry(), null)).toEqual(ALL);
    }
  );

  describe("the team's own manager", () => {
    const perms = PERMS.ownManager;

    it('edits an active current-season entry and its player', () => {
      expect(canEditRosterEntry(perms, entry(), CURRENT)).toEqual(ALL);
    });

    it('edits and reactivates an inactive entry, but not the player while it is inactive', () => {
      expect(canEditRosterEntry(perms, entry({ active: false }), CURRENT)).toEqual({
        edit: true,
        activate: true,
        editPlayer: false,
      });
    });

    it('cannot reactivate a player who is active on another team this season (no poach)', () => {
      expect(canEditRosterEntry(perms, entry({ active: false, activeElsewhere: true }), CURRENT)).toEqual({
        edit: true,
        activate: false,
        editPlayer: false,
      });
    });

    it('keeps an already-active entry editable: active to active is not re-checked', () => {
      expect(canEditRosterEntry(perms, entry({ activeElsewhere: true }), CURRENT)).toEqual(ALL);
    });

    it('does nothing in a past or archived season', () => {
      expect(canEditRosterEntry(perms, entry({ seasonId: PAST }), CURRENT)).toEqual(NONE);
      expect(canEditRosterEntry(perms, entry({ seasonId: PAST, active: false }), CURRENT)).toEqual(NONE);
    });

    it('does nothing while the league has no current season', () => {
      expect(canEditRosterEntry(perms, entry(), null)).toEqual(NONE);
    });

    it("does nothing on another team's entry", () => {
      expect(canEditRosterEntry(perms, entry({ teamId: OTHER }), CURRENT)).toEqual(NONE);
    });
  });

  it.each(['otherManager', 'ownTeamAdmin', 'viewer'] as const)('gives a %s nothing', (persona) => {
    expect(canEditRosterEntry(PERMS[persona], entry(), CURRENT)).toEqual(NONE);
    expect(canEditRosterEntry(PERMS[persona], entry({ active: false }), CURRENT)).toEqual(NONE);
  });
});

describe('canEditPlayer (mirrors private.can_edit_player)', () => {
  it('lets league staff edit any player, rostered or not', () => {
    expect(canEditPlayer(PERMS.leagueAdmin, [], CURRENT)).toBe(true);
    expect(canEditPlayer(PERMS.superAdmin, [], null)).toBe(true);
  });

  it('lets a manager edit a player active on their team in the current season only', () => {
    expect(canEditPlayer(PERMS.ownManager, [entry()], CURRENT)).toBe(true);
    // Only where the entry is and whether it is active matter (a history row has no activeElsewhere).
    expect(canEditPlayer(PERMS.ownManager, [{ teamId: OWN, seasonId: CURRENT, active: true }], CURRENT)).toBe(true);
    expect(canEditPlayer(PERMS.ownManager, [entry({ active: false })], CURRENT)).toBe(false);
    expect(canEditPlayer(PERMS.ownManager, [entry({ seasonId: PAST })], CURRENT)).toBe(false);
    expect(canEditPlayer(PERMS.ownManager, [entry({ teamId: OTHER })], CURRENT)).toBe(false);
    expect(canEditPlayer(PERMS.ownManager, [entry({ seasonId: PAST }), entry()], CURRENT)).toBe(true);
    expect(canEditPlayer(PERMS.ownManager, [], CURRENT)).toBe(false);
  });

  it('never lets a team admin or viewer edit a player', () => {
    expect(canEditPlayer(PERMS.ownTeamAdmin, [entry()], CURRENT)).toBe(false);
    expect(canEditPlayer(PERMS.viewer, [entry()], CURRENT)).toBe(false);
  });
});

describe('rosterErrorMessage', () => {
  const pg = (code: string, message = '') => ({ code, message });

  it('names the field whose CHECK refused', () => {
    const check = (name: string) => pg('23514', `new row violates check constraint "${name}"`);
    expect(rosterErrorMessage(check('players_first_name_length'), 'x')).toBe(FIRST_NAME_MESSAGE);
    expect(rosterErrorMessage(check('players_last_name_length'), 'x')).toBe(LAST_NAME_MESSAGE);
    expect(rosterErrorMessage(check('roster_entries_jersey_number_format'), 'x')).toBe(JERSEY_MESSAGE);
    expect(rosterErrorMessage(check('roster_entries_primary_position_check'), 'x')).toBe(POSITION_MESSAGE);
    expect(rosterErrorMessage(check('something_else'), 'x')).toBe(INVALID_DETAILS_MESSAGE);
  });

  it('explains the roster refusals in plain words', () => {
    expect(
      rosterErrorMessage(
        pg('42501', 'player 123 is already active on another team this season; only league staff may roster them on a second team'),
        'x'
      )
    ).toBe(POACH_MESSAGE);
    expect(
      rosterErrorMessage(pg('42501', 'only league staff may change rosters outside the current season'), 'x')
    ).toBe(PAST_SEASON_MESSAGE);
    expect(rosterErrorMessage(pg('42501', 'new row violates row-level security policy'), 'x')).toBe(
      NOT_ALLOWED_MESSAGE
    );
    expect(rosterErrorMessage(pg('55000', 'season 1 is archived; unarchive it first'), 'x')).toBe(
      ARCHIVED_SEASON_MESSAGE
    );
    expect(rosterErrorMessage(pg('23505', 'duplicate key value violates unique constraint'), 'x')).toBe(
      ALREADY_ON_ROSTER_MESSAGE
    );
    expect(rosterErrorMessage(pg('P0002'), 'x')).toBe(NOT_FOUND_MESSAGE);
    expect(rosterErrorMessage(pg('22007', 'invalid input syntax for type date'), 'x')).toBe(INVALID_DETAILS_MESSAGE);
    expect(rosterErrorMessage(pg('22001', 'value too long for type character varying(3)'), 'x')).toBe(
      INVALID_DETAILS_MESSAGE
    );
    expect(rosterErrorMessage(pg('22008', 'date/time field value out of range: "2014-02-30"'), 'x')).toBe(
      INVALID_DETAILS_MESSAGE
    );
    expect(rosterErrorMessage(pg('22023', 'invalid parameter value'), 'x')).toBe(INVALID_DETAILS_MESSAGE);
  });

  it('never shows raw database text for other codes', () => {
    expect(rosterErrorMessage(pg('PGRST116', 'JSON object requested, multiple (or no) rows returned'), 'Could not load.')).toBe(
      'Could not load.'
    );
    expect(rosterErrorMessage(pg('42P01', 'relation "x" does not exist'), 'Could not load.')).toBe('Could not load.');
  });

  it('shows an error without a code only when it is marked friendly', () => {
    expect(rosterErrorMessage(new FriendlyError('Enter a first name.'), 'x')).toBe('Enter a first name.');
    expect(rosterErrorMessage(new PlayerNotRosteredError('Ann Lee was added…', 'p1'), 'x')).toBe('Ann Lee was added…');
    // A network failure or a bug carries technical text: the screen's fallback instead.
    expect(rosterErrorMessage(new Error('Network request failed'), 'Could not save.')).toBe('Could not save.');
    expect(rosterErrorMessage(new TypeError("Cannot read properties of undefined (reading 'id')"), 'Could not load.')).toBe(
      'Could not load.'
    );
    expect(rosterErrorMessage(new FriendlyError(''), 'Could not save.')).toBe('Could not save.');
    expect(rosterErrorMessage(null, 'Could not save.')).toBe('Could not save.');
  });
});

const player = (
  id: string,
  firstName: string,
  lastName: string,
  currentTeams: LeaguePlayer['currentTeams'] = []
): LeaguePlayer => ({ id, firstName, lastName, bats: null, throws: null, birthdate: null, currentTeams });

const onTeam = (teamId: string, active = true) => ({ teamId, teamName: teamId, jerseyNumber: '1', active });

describe('isUnrostered and filterPlayers', () => {
  const PLAYERS = [
    player('p1', 'Ann', 'Lee', [onTeam(OWN)]),
    player('p2', 'Bo', 'Annis', [onTeam(OTHER, false)]),
    player('p3', 'Cy', 'Young'),
  ];

  it('counts a player as unrostered with no active entry this season', () => {
    expect(PLAYERS.map(isUnrostered)).toEqual([false, true, true]);
  });

  it('matches every word of the search in the full name, ignoring case and spaces', () => {
    expect(filterPlayers(PLAYERS, 'ann', false).map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(filterPlayers(PLAYERS, '  ANN   lee ', false).map((p) => p.id)).toEqual(['p1']);
    expect(filterPlayers(PLAYERS, 'young cy', false).map((p) => p.id)).toEqual(['p3']);
    expect(filterPlayers(PLAYERS, '', false)).toHaveLength(3);
    expect(filterPlayers(PLAYERS, 'zed', false)).toEqual([]);
  });

  it('can show only the unrostered players', () => {
    expect(filterPlayers(PLAYERS, '', true).map((p) => p.id)).toEqual(['p2', 'p3']);
    expect(filterPlayers(PLAYERS, 'ann', true).map((p) => p.id)).toEqual(['p2']);
  });
});

describe('labels', () => {
  it("describes a player's teams this season", () => {
    expect(currentTeamsLabel(player('p', 'A', 'B'))).toBe(UNROSTERED_LABEL);
    expect(
      currentTeamsLabel(
        player('p', 'A', 'B', [
          { teamId: 't1', teamName: 'Tigers', jerseyNumber: '00', active: true },
          { teamId: 't2', teamName: 'Bears', jerseyNumber: null, active: true },
          { teamId: 't3', teamName: 'Hawks', jerseyNumber: '4', active: false },
        ])
      )
    ).toBe('Tigers #00, Bears, Hawks (inactive)');
  });

  it("lists a player's known facts", () => {
    expect(playerFactsLabel({ bats: 'R', throws: 'L', birthdate: '2014-05-09' })).toBe(
      'Bats R · Throws L · Born 2014-05-09'
    );
    expect(playerFactsLabel({ bats: null, throws: 'R', birthdate: null })).toBe('Throws R');
    expect(playerFactsLabel({ bats: null, throws: null, birthdate: null })).toBe('');
  });

  it('describes one roster history entry', () => {
    const base: PlayerHistoryEntry = {
      entryId: 'e', teamId: 't', teamName: 'Tigers', seasonId: 's', seasonName: 'S', seasonStartsOn: null,
      isCurrent: true, archived: false, jerseyNumber: '7', primaryPosition: 'SS', active: true,
    };
    expect(historyEntryLabel(base)).toBe('Tigers · #7 · SS');
    expect(historyEntryLabel({ ...base, jerseyNumber: null, primaryPosition: null, active: false })).toBe(
      'Tigers · Inactive'
    );
  });
});

describe('addToRosterCandidates', () => {
  const PLAYERS = [
    player('free', 'Free', 'Agent'),
    player('mine', 'On', 'Mine', [onTeam(OWN)]),
    player('benched', 'Benched', 'Mine', [onTeam(OWN, false)]),
    player('theirs', 'On', 'Theirs', [onTeam(OTHER)]),
    player('left', 'Left', 'Theirs', [onTeam(OTHER, false)]),
  ];

  it('offers a manager only players not active on another team, and not already on this one', () => {
    expect(addToRosterCandidates(PLAYERS, OWN, false).map((p) => p.id)).toEqual(['free', 'left']);
  });

  it('offers league staff players active elsewhere too', () => {
    expect(addToRosterCandidates(PLAYERS, OWN, true).map((p) => p.id)).toEqual(['free', 'theirs', 'left']);
  });
});

describe('transferTargets', () => {
  const team = (id: string, deletedAt?: string | null) => ({ id, name: id, deletedAt });
  const TEAMS = [team('a'), team('b'), team('gone', '2026-10-01T00:00:00Z'), team('c', null)];

  it('lists the live teams other than the one the player leaves', () => {
    expect(transferTargets(TEAMS, 'a').map((t) => t.id)).toEqual(['b', 'c']);
  });

  it('leaves out every team the player is active on, when there are several', () => {
    expect(transferTargets(TEAMS, ['a', 'b']).map((t) => t.id)).toEqual(['c']);
  });

  it('keeps teams that carry no deletion mark (the app only loads live teams)', () => {
    expect(transferTargets([{ id: 'a' }, { id: 'b' }], 'a')).toEqual([{ id: 'b' }]);
  });
});

describe('transferConfirmation', () => {
  it('asks the question the brief words', () => {
    expect(
      transferConfirmation({ playerName: 'Ann Ace', fromTeams: ['Hawk'], toTeam: 'Bears', seasonName: '2026 Season' })
    ).toBe(
      "Move Ann Ace from Hawk to Bears for 2026 Season? They leave Hawk's active roster now. Games already started are not changed."
    );
  });

  it("puts the apostrophe after the s of a name that ends in s: Tigers'", () => {
    expect(
      transferConfirmation({ playerName: 'Ann Ace', fromTeams: ['Tigers'], toTeam: 'Bears', seasonName: '2026 Season' })
    ).toBe(
      "Move Ann Ace from Tigers to Bears for 2026 Season? They leave Tigers' active roster now. Games already started are not changed."
    );
    expect(
      transferConfirmation({ playerName: 'Ann Ace', fromTeams: ['Chas'], toTeam: 'Bears', seasonName: 'S' })
    ).toContain("They leave Chas' active roster now.");
  });

  it('names every roster the player leaves when they are active on several teams', () => {
    expect(
      transferConfirmation({
        playerName: 'Ann Ace',
        fromTeams: ['Tigers', 'Hawks'],
        toTeam: 'Bears',
        seasonName: '2026 Season',
      })
    ).toBe(
      'Move Ann Ace from Tigers and Hawks to Bears for 2026 Season? They leave the active rosters of Tigers and Hawks now. Games already started are not changed.'
    );
  });
});

describe('joinNames', () => {
  it('reads "A", "A and B" and "A, B and C"', () => {
    expect(joinNames(['A'])).toBe('A');
    expect(joinNames(['A', 'B'])).toBe('A and B');
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C');
    expect(joinNames(['A', 'B', 'C', 'D'])).toBe('A, B, C and D');
  });

  it('is used for three or more source teams in the confirmation', () => {
    expect(
      transferConfirmation({ playerName: 'Ann', fromTeams: ['A', 'B', 'C'], toTeam: 'D', seasonName: 'S' })
    ).toBe(
      'Move Ann from A, B and C to D for S? They leave the active rosters of A, B and C now. Games already started are not changed.'
    );
  });
});

describe('transferErrorMessage', () => {
  const pg = (code: string, message = '') => ({ code, message });

  it('says "already on that team" only for that refusal', () => {
    expect(transferErrorMessage(pg('22023', 'player 1 is already active on that team'), 'x')).toBe(
      ALREADY_ON_TEAM_MESSAGE
    );
    expect(ALREADY_ON_TEAM_MESSAGE).toBe("They're already on that team.");
  });

  it('gives each other 22023 refusal its own plain text', () => {
    const deletedTeam = transferErrorMessage(pg('22023', 'team 9 is deleted'), 'x');
    const notPlayer = transferErrorMessage(pg('22023', 'player 1 is not a live player of this league'), 'x');
    const foreignSeason = transferErrorMessage(pg('22023', 'season 2 is not in this league'), 'x');
    expect(deletedTeam).toBe('That team has been deleted. Pick another team.');
    expect(notPlayer).toBe('This player is no longer in the league.');
    expect(foreignSeason).toBe("That season isn't in this league.");
    expect(new Set([deletedTeam, notPlayer, foreignSeason, ALREADY_ON_TEAM_MESSAGE]).size).toBe(4);
  });

  it('does not call an unknown 22023 "already on that team"', () => {
    expect(transferErrorMessage(pg('22023', 'invalid parameter value'), 'x')).toBe(INVALID_DETAILS_MESSAGE);
  });

  it('maps an archived season and a non-staff caller', () => {
    expect(transferErrorMessage(pg('55000', 'season 1 is archived or deleted'), 'x')).toBe(
      TRANSFER_SEASON_ARCHIVED_MESSAGE
    );
    expect(TRANSFER_SEASON_ARCHIVED_MESSAGE).toBe('That season is archived.');
    expect(transferErrorMessage(pg('42501', 'only league staff may transfer players'), 'x')).toBe(
      TRANSFER_NOT_ALLOWED_MESSAGE
    );
    expect(TRANSFER_NOT_ALLOWED_MESSAGE).toBe('Only league staff can transfer players.');
  });

  it('leaves everything else to rosterErrorMessage', () => {
    expect(transferErrorMessage(pg('23514', 'violates check constraint "roster_entries_jersey_number_format"'), 'x')).toBe(
      JERSEY_MESSAGE
    );
    expect(transferErrorMessage(pg('42P01', 'relation "x" does not exist'), 'Could not transfer.')).toBe(
      'Could not transfer.'
    );
    expect(transferErrorMessage(new FriendlyError('Enter a first name.'), 'x')).toBe('Enter a first name.');
    expect(transferErrorMessage(new Error('Network request failed'), 'Could not transfer.')).toBe('Could not transfer.');
  });
});

describe('historyBySeason', () => {
  const row = (patch: Partial<PlayerHistoryEntry>): PlayerHistoryEntry => ({
    entryId: 'e',
    teamId: OWN,
    teamName: 'Own',
    seasonId: CURRENT,
    seasonName: '2026 Season',
    seasonStartsOn: '2026-04-01',
    isCurrent: true,
    archived: false,
    jerseyNumber: '7',
    primaryPosition: null,
    active: true,
    ...patch,
  });

  it('groups by season, current first, then live, then archived, latest first', () => {
    const groups = historyBySeason([
      row({ entryId: 'old', seasonId: 'old', seasonName: '2024', seasonStartsOn: '2024-04-01', isCurrent: false, archived: true }),
      row({ entryId: 'cur-b', teamName: 'Bears', active: false }),
      row({ entryId: 'prev', seasonId: 'prev', seasonName: '2025', seasonStartsOn: '2025-04-01', isCurrent: false, archived: true }),
      row({ entryId: 'next', seasonId: 'next', seasonName: '2027', seasonStartsOn: null, isCurrent: false }),
      row({ entryId: 'cur-a', teamName: 'Tigers' }),
    ]);

    expect(groups.map((g) => g.seasonId)).toEqual([CURRENT, 'next', 'prev', 'old']);
    expect(groups[0]).toMatchObject({ seasonName: '2026 Season', isCurrent: true, archived: false });
    // Within a season: active entries first, then by team name.
    expect(groups[0].entries.map((e) => e.entryId)).toEqual(['cur-a', 'cur-b']);
    expect(groups[2]).toMatchObject({ archived: true });
  });

  it('is empty for a player who was never rostered', () => {
    expect(historyBySeason([])).toEqual([]);
  });
});
