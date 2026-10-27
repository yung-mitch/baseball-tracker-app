/**
 * @jest-environment ./jest.timezone-env.js
 * @jest-environment-options {"timeZone": "Asia/Tokyo"}
 */
// The whole file runs with the process (the "device") in Asia/Tokyo, far from every league zone
// tested here, so a result that leaned on the device's zone would come out wrong.
import { FriendlyError } from '@/lib/friendly-error';
import type { GameListItem } from '@/lib/games-api';
import {
  allowedStatusActions,
  canChangeTeams,
  filterGamesByTeam,
  firstUpcomingSectionIndex,
  fromUtcIso,
  GAME_STATUSES,
  gameWhenLabel,
  groupGamesByLocalDate,
  isUsableTimeZone,
  LINEUPS_TEAM_CHANGE_MESSAGE,
  LIVE_NOW_TITLE,
  localDateTitle,
  MAX_VENUE_LENGTH,
  scheduleErrorMessage,
  scheduleSections,
  STATUS_ACTION_TARGET,
  teamFilterOptions,
  timeLabel,
  toUtcIso,
  UNSCHEDULED_TITLE,
  validateScheduleInput,
  type StatusAction,
} from '@/lib/schedule';

const CHICAGO = 'America/Chicago';
const HONOLULU = 'Pacific/Honolulu';

describe('the test environment', () => {
  it('runs with the device zone set to Asia/Tokyo', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
    expect(new Date(0).getTimezoneOffset()).toBe(-540);
    expect(new Date('2026-03-09T00:00:00Z').getHours()).toBe(9);
  });
});

describe('toUtcIso and fromUtcIso', () => {
  it('round-trips local time across DST', () => {
    // 2026-03-08 and 2026-11-01 are the US spring-forward and fall-back Sundays.
    const cases: [string, string, string, string][] = [
      [CHICAGO, '2026-03-07', '19:00', '2026-03-08T01:00:00.000Z'], // CST, UTC-6
      [CHICAGO, '2026-03-08', '19:00', '2026-03-09T00:00:00.000Z'], // CDT, UTC-5
      [CHICAGO, '2026-10-31', '19:00', '2026-11-01T00:00:00.000Z'], // CDT
      [CHICAGO, '2026-11-01', '19:00', '2026-11-02T01:00:00.000Z'], // CST
      [HONOLULU, '2026-03-08', '19:00', '2026-03-09T05:00:00.000Z'], // HST all year, UTC-10
      [HONOLULU, '2026-11-01', '19:00', '2026-11-02T05:00:00.000Z'],
    ];
    for (const [zone, date, time, iso] of cases) {
      expect(toUtcIso(date, time, zone)).toBe(iso);
      expect(fromUtcIso(iso, zone)).toEqual({ date, time });
    }
  });

  it('moves a time in the spring-forward gap to the first valid minute', () => {
    // Chicago clocks jump from 01:59 CST to 03:00 CDT (08:00 UTC).
    expect(toUtcIso('2026-03-08', '02:30', CHICAGO)).toBe('2026-03-08T08:00:00.000Z');
    expect(toUtcIso('2026-03-08', '02:00', CHICAGO)).toBe('2026-03-08T08:00:00.000Z');
    expect(toUtcIso('2026-03-08', '02:59', CHICAGO)).toBe('2026-03-08T08:00:00.000Z');
    expect(fromUtcIso('2026-03-08T08:00:00.000Z', CHICAGO)).toEqual({ date: '2026-03-08', time: '03:00' });
    // The minutes either side of the gap are left alone.
    expect(toUtcIso('2026-03-08', '01:59', CHICAGO)).toBe('2026-03-08T07:59:00.000Z');
    expect(toUtcIso('2026-03-08', '03:00', CHICAGO)).toBe('2026-03-08T08:00:00.000Z');
  });

  it('takes the earlier instant for an ambiguous fall-back time', () => {
    // 01:30 happens twice: first in CDT (06:30 UTC), then in CST (07:30 UTC).
    expect(toUtcIso('2026-11-01', '01:30', CHICAGO)).toBe('2026-11-01T06:30:00.000Z');
    expect(fromUtcIso('2026-11-01T06:30:00.000Z', CHICAGO)).toEqual({ date: '2026-11-01', time: '01:30' });
    expect(fromUtcIso('2026-11-01T07:30:00.000Z', CHICAGO)).toEqual({ date: '2026-11-01', time: '01:30' });
    expect(toUtcIso('2026-11-01', '02:00', CHICAGO)).toBe('2026-11-01T08:00:00.000Z');
  });

  it('handles half-hour zones, a southern-hemisphere change and old zone names', () => {
    expect(toUtcIso('2026-03-08', '19:00', 'Asia/Kolkata')).toBe('2026-03-08T13:30:00.000Z');
    expect(toUtcIso('2026-03-08', '19:00', 'Asia/Calcutta')).toBe('2026-03-08T13:30:00.000Z');
    // Sydney falls back on 2026-04-05 (AEDT UTC+11 to AEST UTC+10).
    expect(toUtcIso('2026-04-04', '19:00', 'Australia/Sydney')).toBe('2026-04-04T08:00:00.000Z');
    expect(toUtcIso('2026-04-05', '19:00', 'Australia/Sydney')).toBe('2026-04-05T09:00:00.000Z');
    // Lord Howe moves by 30 minutes; its spring gap is 02:00 to 02:30 on 2026-10-04.
    expect(toUtcIso('2026-10-04', '02:15', 'Australia/Lord_Howe')).toBe('2026-10-03T15:30:00.000Z');
    expect(fromUtcIso('2026-10-03T15:30:00.000Z', 'Australia/Lord_Howe')).toEqual({
      date: '2026-10-04',
      time: '02:30',
    });
  });

  it('crosses midnight and the year end into the right local date', () => {
    expect(fromUtcIso('2027-01-01T05:59:00Z', CHICAGO)).toEqual({ date: '2026-12-31', time: '23:59' });
    expect(fromUtcIso('2027-01-01T06:00:00Z', CHICAGO)).toEqual({ date: '2027-01-01', time: '00:00' });
    expect(toUtcIso('2027-01-01', '00:00', CHICAGO)).toBe('2027-01-01T06:00:00.000Z');
  });

  it('gives the same answers without formatToParts (engines that only have format)', () => {
    const proto = Intl.DateTimeFormat.prototype as { formatToParts?: unknown };
    const original = proto.formatToParts;
    delete proto.formatToParts;
    try {
      expect(typeof new Intl.DateTimeFormat('en-US').formatToParts).toBe('undefined');
      expect(toUtcIso('2026-03-08', '19:00', CHICAGO)).toBe('2026-03-09T00:00:00.000Z');
      expect(toUtcIso('2026-03-08', '02:30', CHICAGO)).toBe('2026-03-08T08:00:00.000Z');
      expect(toUtcIso('2026-11-01', '01:30', CHICAGO)).toBe('2026-11-01T06:30:00.000Z');
      expect(fromUtcIso('2026-11-02T05:00:00.000Z', HONOLULU)).toEqual({ date: '2026-11-01', time: '19:00' });
    } finally {
      proto.formatToParts = original;
    }
  });

  it('says whether a zone can be used on this device', () => {
    expect(isUsableTimeZone(CHICAGO)).toBe(true);
    expect(isUsableTimeZone('Asia/Calcutta')).toBe(true);
    expect(isUsableTimeZone('Mars/Olympus')).toBe(false);
    expect(isUsableTimeZone('')).toBe(false);
  });

  it('says a zone is unusable when the engine misreads a known instant', () => {
    const proto = Intl.DateTimeFormat.prototype as { formatToParts?: unknown };
    const original = proto.formatToParts;
    // `format` is an accessor on the prototype; every formatter (cached ones too) reads it there.
    const formatDescriptor = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format')!;
    let output = '';
    delete proto.formatToParts;
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', { configurable: true, get: () => () => output });
    try {
      // An engine without formatToParts that also ignores hourCycle.
      output = '01/02/2026, 01:05 PM';
      expect(isUsableTimeZone(CHICAGO)).toBe(false);
      // An engine that writes the year first.
      output = '2026/01/02 13:05';
      expect(isUsableTimeZone(CHICAGO)).toBe(false);
      // The layout the fallback expects.
      output = '01/02/2026, 13:05';
      expect(isUsableTimeZone(CHICAGO)).toBe(true);
    } finally {
      Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', formatDescriptor);
      proto.formatToParts = original;
    }
    expect(isUsableTimeZone(CHICAGO)).toBe(true);
  });

  it('refuses an impossible date or time, an unknown zone and an unreadable instant', () => {
    expect(() => toUtcIso('2026-02-30', '19:00', CHICAGO)).toThrow(RangeError);
    expect(() => toUtcIso('2026-03-08', '24:00', CHICAGO)).toThrow(RangeError);
    expect(() => toUtcIso('2026-03-08', '7pm', CHICAGO)).toThrow(RangeError);
    expect(() => toUtcIso('2026-03-08', '19:00', 'Mars/Olympus')).toThrow(RangeError);
    expect(() => fromUtcIso('not a date', CHICAGO)).toThrow(RangeError);
  });
});

describe('labels', () => {
  it('names a local date without consulting any zone', () => {
    expect(localDateTitle('2026-03-08')).toBe('Sun, Mar 8, 2026');
    expect(localDateTitle('2027-01-01')).toBe('Fri, Jan 1, 2027');
  });

  it('writes 24-hour times on a 12-hour clock', () => {
    expect(timeLabel('00:05')).toBe('12:05 AM');
    expect(timeLabel('12:00')).toBe('12:00 PM');
    expect(timeLabel('19:00')).toBe('7:00 PM');
  });

  it("says when a game is in the league's zone", () => {
    expect(gameWhenLabel('2026-03-09T00:00:00Z', CHICAGO)).toBe('Sun, Mar 8, 2026 · 7:00 PM');
    expect(gameWhenLabel('2026-03-09T00:00:00Z', 'Asia/Tokyo')).toBe('Mon, Mar 9, 2026 · 9:00 AM');
    expect(gameWhenLabel(null, CHICAGO)).toBe(UNSCHEDULED_TITLE);
  });
});

const look = (name: string) => ({ name, abbreviation: null, primaryColor: null, secondaryColor: null });

function game(id: string, scheduledAt: string | null, homeTeamId = 'bears', awayTeamId = 'tigers'): GameListItem {
  const names: Record<string, string> = { bears: 'Bears', tigers: 'Tigers', hawks: 'Hawks' };
  return {
    id,
    status: 'scheduled',
    scheduledAt,
    createdAt: '2026-01-01T00:00:00Z',
    homeTeamId,
    awayTeamId,
    scorerTeamId: homeTeamId,
    homeName: names[homeTeamId],
    awayName: names[awayTeamId],
    homeTeam: look(names[homeTeamId]),
    awayTeam: look(names[awayTeamId]),
    venue: null,
    forfeitWinnerTeamId: null,
    seasonId: 's1',
  };
}

describe('groupGamesByLocalDate', () => {
  const games = [
    game('late', '2026-03-10T01:00:00Z'), // Mar 9, 20:00 in Chicago
    game('none', null),
    game('evening', '2026-03-09T00:00:00Z'), // Mar 8, 19:00 in Chicago (Mar 9 in UTC)
    game('morning', '2026-03-08T15:00:00Z'), // Mar 8, 10:00
    game('none2', null),
  ];

  it("groups by the league's local date, ascending, with unscheduled games last", () => {
    const sections = groupGamesByLocalDate(games, CHICAGO);
    expect(sections.map((s) => [s.date, s.title, s.games.map((g) => g.id)])).toEqual([
      ['2026-03-08', 'Sun, Mar 8, 2026', ['morning', 'evening']],
      ['2026-03-09', 'Mon, Mar 9, 2026', ['late']],
      ['', UNSCHEDULED_TITLE, ['none', 'none2']],
    ]);
  });

  it('puts the same instants on other dates for a league in another zone', () => {
    const sections = groupGamesByLocalDate(games, 'Asia/Tokyo');
    expect(sections.map((s) => [s.date, s.games.map((g) => g.id)])).toEqual([
      ['2026-03-09', ['morning', 'evening']],
      ['2026-03-10', ['late']],
      ['', ['none', 'none2']],
    ]);
  });

  it('has no Unscheduled section when every game has a time, and nothing for no games', () => {
    expect(groupGamesByLocalDate([game('a', '2026-03-08T15:00:00Z')], CHICAGO).map((s) => s.title)).toEqual([
      'Sun, Mar 8, 2026',
    ]);
    expect(groupGamesByLocalDate([], CHICAGO)).toEqual([]);
  });
});

describe('scheduleSections', () => {
  const live = { ...game('live', '2026-03-08T20:00:00Z'), status: 'in_progress' };
  const suspended = { ...game('susp', '2026-03-01T20:00:00Z'), status: 'suspended' };
  const games = [game('later', '2026-03-10T01:00:00Z'), live, game('none', null), suspended, game('early', '2026-03-08T15:00:00Z')];

  it('pins in-progress and suspended games in "Live now" at the top, the rest by local date', () => {
    expect(scheduleSections(games, CHICAGO).map((s) => [s.kind, s.title, s.games.map((g) => g.id)])).toEqual([
      ['live', LIVE_NOW_TITLE, ['susp', 'live']],
      ['date', 'Sun, Mar 8, 2026', ['early']],
      ['date', 'Mon, Mar 9, 2026', ['later']],
      ['unscheduled', UNSCHEDULED_TITLE, ['none']],
    ]);
  });

  it('has no "Live now" section when nothing is live', () => {
    expect(scheduleSections([game('a', '2026-03-08T15:00:00Z')], CHICAGO).map((s) => s.kind)).toEqual(['date']);
  });

  it('lists every game in one section, in time order, when the zone is unusable', () => {
    expect(scheduleSections(games, null).map((s) => [s.kind, s.games.map((g) => g.id)])).toEqual([
      ['live', ['susp', 'live']],
      ['all', ['early', 'later', 'none']],
    ]);
  });
});

describe('firstUpcomingSectionIndex', () => {
  const sections = scheduleSections(
    [game('a', '2026-03-08T15:00:00Z'), game('b', '2026-03-10T01:00:00Z'), game('c', '2026-03-20T01:00:00Z'), game('n', null)],
    CHICAGO
  );

  it("opens at today's section, or the next one with games", () => {
    expect(firstUpcomingSectionIndex(sections, '2026-03-08')).toBe(0);
    expect(firstUpcomingSectionIndex(sections, '2026-03-09')).toBe(1);
    expect(firstUpcomingSectionIndex(sections, '2026-03-10')).toBe(2);
  });

  it('opens at the last dated section once every game is past', () => {
    expect(firstUpcomingSectionIndex(sections, '2026-04-01')).toBe(2);
  });

  it('stays at the top when games are live, or nothing is dated', () => {
    const withLive = scheduleSections([{ ...game('l', '2026-03-08T15:00:00Z'), status: 'in_progress' }, game('b', '2026-03-10T01:00:00Z')], CHICAGO);
    expect(firstUpcomingSectionIndex(withLive, '2026-03-09')).toBe(0);
    expect(firstUpcomingSectionIndex(scheduleSections([game('n', null)], CHICAGO), '2026-03-09')).toBe(0);
    expect(firstUpcomingSectionIndex([], '2026-03-09')).toBe(0);
  });
});

describe('filterGamesByTeam', () => {
  const games = [game('g1', null, 'bears', 'tigers'), game('g2', null, 'hawks', 'bears'), game('g3', null, 'hawks', 'tigers')];

  it("keeps a team's home and away games", () => {
    expect(filterGamesByTeam(games, 'bears').map((g) => g.id)).toEqual(['g1', 'g2']);
    expect(filterGamesByTeam(games, 'tigers').map((g) => g.id)).toEqual(['g1', 'g3']);
  });

  it('keeps every game with no team picked', () => {
    expect(filterGamesByTeam(games, null)).toEqual(games);
  });

  it('lists the teams that have games, by name', () => {
    expect(teamFilterOptions(games)).toEqual([
      { id: 'bears', name: 'Bears' },
      { id: 'hawks', name: 'Hawks' },
      { id: 'tigers', name: 'Tigers' },
    ]);
  });
});

// The status transition table, copied by hand from games_update_guard
// (supabase/migrations/20261025000200_phase3_league_ops.sql) and data-model.md, so this test does
// not just compare schedule.ts with itself.
const DB_TRANSITIONS: Record<string, string[]> = {
  scheduled: ['in_progress', 'postponed', 'cancelled', 'forfeited'],
  postponed: ['scheduled', 'cancelled'],
  cancelled: ['scheduled'],
  in_progress: ['final', 'suspended', 'forfeited'],
  suspended: ['in_progress', 'forfeited'],
  final: ['in_progress', 'forfeited'],
  forfeited: [],
};

describe('allowedStatusActions', () => {
  const staff = { canManageLeague: true };
  const notStaff = { canManageLeague: false };

  it.each([
    ['scheduled', ['edit', 'postpone', 'cancel', 'forfeit']],
    ['postponed', ['edit', 'reschedule', 'cancel']],
    ['cancelled', ['edit', 'restore']],
    ['in_progress', ['edit', 'forfeit']],
    ['suspended', ['edit', 'forfeit']],
    ['final', ['edit', 'reopen', 'forfeit']],
    ['forfeited', ['edit']],
  ])('offers league staff the actions for a %s game', (status, actions) => {
    expect(allowedStatusActions({ status }, staff)).toEqual(actions);
  });

  it.each(GAME_STATUSES)('offers nothing to anyone else for a %s game', (status) => {
    expect(allowedStatusActions({ status }, notStaff)).toEqual([]);
  });

  it('offers nothing for an unknown status', () => {
    expect(allowedStatusActions({ status: 'abandoned' }, staff)).toEqual([]);
  });

  it('never offers a move the database refuses', () => {
    expect([...GAME_STATUSES].sort()).toEqual(Object.keys(DB_TRANSITIONS).sort());
    for (const status of GAME_STATUSES) {
      for (const perms of [staff, notStaff]) {
        for (const action of allowedStatusActions({ status }, perms)) {
          if (action === 'edit') continue; // not a status change: the status stays as it is
          const target = STATUS_ACTION_TARGET[action as Exclude<StatusAction, 'edit'>];
          expect([status, action, DB_TRANSITIONS[status].includes(target)]).toEqual([status, action, true]);
        }
      }
    }
  });

  it('lets the teams and season change only before a game is under way', () => {
    expect(GAME_STATUSES.filter(canChangeTeams)).toEqual(['scheduled', 'postponed']);
  });
});

describe('validateScheduleInput', () => {
  const OK = {
    date: '2026-03-08',
    time: '19:00',
    homeTeamId: 'bears',
    awayTeamId: 'tigers',
    scorerTeamId: '',
    venue: '  Memorial Field ',
  };

  it('accepts a full game, trimming the venue and defaulting the scorer to home', () => {
    expect(validateScheduleInput(OK)).toEqual({
      values: {
        date: '2026-03-08',
        time: '19:00',
        homeTeamId: 'bears',
        awayTeamId: 'tigers',
        scorerTeamId: 'bears',
        venue: 'Memorial Field',
      },
    });
  });

  it('accepts the away team as scorer, and pads a one-digit hour', () => {
    expect(validateScheduleInput({ ...OK, scorerTeamId: 'tigers', time: '7:05' }).values).toMatchObject({
      scorerTeamId: 'tigers',
      time: '07:05',
    });
  });

  it('checks the date', () => {
    for (const date of ['', '2026-3-8', '2026-02-29', '2026-13-01', '08/03/2026']) {
      expect(validateScheduleInput({ ...OK, date }).errors?.date).toMatch(/YYYY-MM-DD/);
    }
    expect(validateScheduleInput({ ...OK, date: '2028-02-29' }).errors).toBeUndefined();
  });

  it('checks the time at its boundaries', () => {
    for (const time of ['00:00', '23:59', '0:00', '9:30']) {
      expect(validateScheduleInput({ ...OK, time }).errors).toBeUndefined();
    }
    for (const time of ['', '24:00', '23:60', '7', '7pm', '19:0', '019:00', '-1:00']) {
      expect(validateScheduleInput({ ...OK, time }).errors?.time).toMatch(/HH:MM/);
    }
  });

  it('needs two different teams', () => {
    expect(validateScheduleInput({ ...OK, homeTeamId: '' }).errors?.homeTeamId).toBe('Pick the home team.');
    expect(validateScheduleInput({ ...OK, awayTeamId: '' }).errors?.awayTeamId).toBe('Pick the away team.');
    expect(validateScheduleInput({ ...OK, awayTeamId: 'bears' }).errors?.awayTeamId).toBe(
      'Pick two different teams.'
    );
  });

  it('needs the scorer to be one of the two teams', () => {
    expect(validateScheduleInput({ ...OK, scorerTeamId: 'hawks' }).errors?.scorerTeamId).toBe(
      'The scoring team must be the home or away team.'
    );
  });

  it('leaves a game unscheduled when both date and time are blank, if allowed', () => {
    expect(validateScheduleInput({ ...OK, date: ' ', time: '' }, { allowUnscheduled: true }).values).toMatchObject({
      date: null,
      time: null,
    });
    expect(validateScheduleInput({ ...OK, date: '', time: '19:00' }, { allowUnscheduled: true }).errors?.date).toMatch(
      /YYYY-MM-DD/
    );
    expect(validateScheduleInput({ ...OK, date: '2026-03-08', time: '' }, { allowUnscheduled: true }).errors?.time).toMatch(
      /HH:MM/
    );
    const strict = validateScheduleInput({ ...OK, date: '', time: '' }).errors;
    expect(strict?.date).toMatch(/YYYY-MM-DD/);
    expect(strict?.time).toMatch(/HH:MM/);
  });

  it(`allows a venue of up to ${MAX_VENUE_LENGTH} characters, and none`, () => {
    expect(validateScheduleInput({ ...OK, venue: 'v'.repeat(80) }).values?.venue).toBe('v'.repeat(80));
    expect(validateScheduleInput({ ...OK, venue: ` ${'v'.repeat(80)} ` }).values?.venue).toBe('v'.repeat(80));
    expect(validateScheduleInput({ ...OK, venue: 'v'.repeat(81) }).errors?.venue).toBe(
      'Use 80 characters or fewer.'
    );
    expect(validateScheduleInput({ ...OK, venue: '   ' }).values?.venue).toBeNull();
    expect(validateScheduleInput({ ...OK, venue: '' }).values?.venue).toBeNull();
    // Counted in characters, as the database does, not UTF-16 units.
    expect(validateScheduleInput({ ...OK, venue: '⚾'.repeat(80) }).errors).toBeUndefined();
  });
});

describe('scheduleErrorMessage', () => {
  const FALLBACK = 'Could not save the game.';
  it.each([
    [{ code: '23514', message: 'new row for relation "games" violates check constraint "games_venue_length"' }, 'Venues can be at most 80 characters.'],
    [{ code: '23514', message: 'a game cannot move from cancelled to postponed' }, "That change isn't possible any more: the game's status has changed. Refresh and try again."],
    [{ code: '23514', message: 'new row for relation "games" violates check constraint "games_forfeit_winner_iff_forfeited"' }, 'A forfeit needs a winner: the home or away team.'],
    [{ code: '23514', message: 'new row for relation "games" violates check constraint "games_check"' }, 'Pick two different teams.'],
    [{ code: '23514', message: 'something else' }, "Those details aren't valid."],
    [{ code: '42501', message: 'only league staff may …' }, 'Only league staff can change the schedule.'],
    [{ code: '55000', message: 'season … is archived' }, 'That season is archived. Pick another season.'],
    [{ code: '55000', message: 'game 1 has lineups; clear them before changing its teams' }, LINEUPS_TEAM_CHANGE_MESSAGE],
    [{ code: 'P0002', message: 'x' }, 'That no longer exists. Refresh and try again.'],
    [{ code: '22007', message: 'invalid input syntax' }, "Those details aren't valid."],
    [{ code: '23503', message: 'fk' }, "Those details aren't valid."],
    [{ code: 'XX000', message: 'boom' }, FALLBACK],
    [new Error('fetch failed'), FALLBACK],
    [new FriendlyError('Pick the home team.'), 'Pick the home team.'],
  ])('maps %o', (error, text) => {
    expect(scheduleErrorMessage(error, FALLBACK)).toBe(text);
  });
});
