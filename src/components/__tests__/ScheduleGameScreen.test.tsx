/**
 * @jest-environment ./jest.timezone-env.js
 * @jest-environment-options {"timeZone": "Asia/Tokyo"}
 */
// The device is in Asia/Tokyo and the league in America/Chicago, so the form is proven to read and
// write times in the league's zone, not the device's.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import ScheduleGameRoute from '@/app/(tabs)/games/schedule-game';
import GameScheduleRoute from '@/app/game/[id]/schedule';
import { useGameTeams } from '@/lib/game-api';
import { to12h } from '@/lib/calendar';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { useTeams } from '@/lib/roster-api';
import { DATE_MESSAGE, LINEUPS_TEAM_CHANGE_MESSAGE, SAME_TEAMS_MESSAGE, TIME_MESSAGE, toUtcIso } from '@/lib/schedule';
import { requireSeasonScope } from '@/lib/season';
import { useSeasons } from '@/lib/seasons-api';
import { supabase } from '@/lib/supabase';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
let mockParams: Record<string, string> = {};
const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: { headerLeft?: () => React.ReactNode } }) => {
      const React = jest.requireActual<typeof import('react')>('react');
      return React.createElement(React.Fragment, null, options?.headerLeft?.());
    },
  },
  useLocalSearchParams: () => mockParams,
  // A form opened from another screen: its stack has history, so Back goes back.
  useNavigation: () => ({ getState: () => ({ type: 'stack', index: 1 }), getParent: () => undefined }),
  useRouter: () => ({ back: mockBack, replace: jest.fn(), push: mockPush, canGoBack: () => true }),
}));
// The real schedule hooks run, so the test sees the row the form sends to the database.
jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ ...jest.requireActual('@/lib/roster-api'), useTeams: jest.fn() }));
jest.mock('@/lib/seasons-api', () => ({ ...jest.requireActual('@/lib/seasons-api'), useSeasons: jest.fn() }));
jest.mock('@/lib/game-api', () => ({ ...jest.requireActual('@/lib/game-api'), useGameTeams: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), requireSeasonScope: jest.fn() }));
jest.mock('@/lib/ids', () => ({ newId: () => 'new-game-id' }));


const from = supabase.from as jest.Mock;
const ok = (data: unknown) => ({ isPending: false, isError: false, data, error: null, refetch: jest.fn() });
const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

type Result = { data: unknown; error: { message: string; code?: string } | null };
type Chain = Record<'select' | 'eq' | 'insert' | 'update', jest.Mock> & PromiseLike<Result>;

/** A query builder whose filters return itself; awaiting it gives `result`. */
function chain(result: Result): Chain {
  const then: PromiseLike<Result>['then'] = (onFulfilled, onRejected) =>
    Promise.resolve(result).then(onFulfilled, onRejected);
  const c = { then } as unknown as Chain;
  for (const m of ['select', 'eq', 'insert', 'update'] as const) c[m] = jest.fn(() => c);
  return c;
}

const TEAMS = [
  { id: 'home', name: 'Bears', shortName: null, abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null },
  { id: 'away', name: 'Tigers', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null },
  { id: 'hawks', name: 'Hawks', shortName: null, abbreviation: 'HAW', primaryColor: null, secondaryColor: null },
];
const SEASONS = [
  { id: 'cur', name: '2026 Season', startsOn: null, endsOn: null, isCurrent: true, archivedAt: null },
  { id: 'fall', name: 'Fall 2026', startsOn: null, endsOn: null, isCurrent: false, archivedAt: null },
  { id: 'old', name: '2025 Season', startsOn: null, endsOn: null, isCurrent: false, archivedAt: '2025-12-01T00:00:00Z' },
];
const GAME = {
  leagueId: 'L',
  homeTeamId: 'home',
  awayTeamId: 'away',
  homeName: 'Bears',
  awayName: 'Tigers',
  homeTeam: { name: 'Bears', abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null },
  awayTeam: { name: 'Tigers', abbreviation: null, primaryColor: null, secondaryColor: null },
  seasonId: 'cur',
  status: 'scheduled',
  scheduledAt: '2026-03-09T00:00:00+00:00', // Sun Mar 8, 19:00 in Chicago
  venue: 'Memorial Field',
  forfeitWinnerTeamId: null,
};

let queryClient: QueryClient;
const show = (ui: ReactElement) =>
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

beforeEach(() => {
  jest.clearAllMocks();
  queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
  mockParams = {};
  as('owner');
  (useLeagueDetails as jest.Mock).mockReturnValue(ok({ id: 'L', name: 'Sunday League', timezone: 'America/Chicago' }));
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  (useSeasons as jest.Mock).mockReturnValue(ok(SEASONS));
  (useGameTeams as jest.Mock).mockReturnValue(ok(GAME));
  (requireSeasonScope as jest.Mock).mockResolvedValue({ leagueId: 'L', seasonId: 'cur' });
});

afterEach(() => queryClient.clear());

type UI = Awaited<ReturnType<typeof show>>;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Pages the month grid to `date`'s month, then taps the day. */
async function pickDate(ui: UI, date: string) {
  const [year, month, day] = date.split('-').map(Number);
  for (let i = 0; i < 240; i += 1) {
    const title = ui.getByRole('header', { name: /^[A-Z][a-z]+ [0-9]{4}$/ }).props.children as string;
    const [name, y] = title.split(' ');
    const diff = (year - Number(y)) * 12 + (month - 1 - MONTH_NAMES.indexOf(name));
    if (diff === 0) break;
    await fireEvent.press(ui.getByLabelText(diff > 0 ? 'Next month' : 'Previous month'));
  }
  await fireEvent.press(ui.getByLabelText(`${MONTH_NAMES[month - 1]} ${day}, ${year}`));
}

/** Taps the hour, minute and AM/PM for a 24-hour `HH:MM`. */
async function pickTime(ui: UI, time24: string) {
  const { hour, minute, meridiem } = to12h(time24);
  await fireEvent.press(ui.getByLabelText(`Hour ${hour}`));
  if (minute % 15 === 0) await fireEvent.press(ui.getByLabelText(`Minute ${String(minute).padStart(2, '0')}`));
  else await fireEvent.changeText(ui.getByLabelText('Other minute (0-59)'), String(minute));
  await fireEvent.press(ui.getByLabelText(`Time of day ${meridiem}`));
}

async function fill(ui: UI, values: { date?: string; time?: string; venue?: string }) {
  if (values.date !== undefined) await pickDate(ui, values.date);
  if (values.time !== undefined) await pickTime(ui, values.time);
  if (values.venue !== undefined) await fireEvent.changeText(ui.getByLabelText('Venue (optional)'), values.venue);
}

it('runs with the device in another zone than the league', () => {
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
});

describe.each(['viewer', 'scorer'] as const)('as %s', (persona) => {
  it('shows a notice instead of the form', async () => {
    as(persona);
    const ui = await show(<ScheduleGameRoute />);
    expect(ui.getByText("You can't schedule games")).toBeTruthy();
    expect(ui.queryByLabelText('Previous month')).toBeNull();
  });
});

describe.each(['owner', 'originalOwner'] as const)('as %s', (persona) => {
  it("schedules a game at the UTC instant of the league's local time", async () => {
    as(persona);
    const insert = chain({ data: null, error: null });
    from.mockReturnValue(insert);
    const ui = await show(<ScheduleGameRoute />);

    expect(ui.getByText(/America\/Chicago/)).toBeTruthy();
    await fill(ui, { date: '2026-03-08', time: '19:00', venue: ' Memorial Field ' });
    await fireEvent.press(ui.getByLabelText('Home team: Bears'));
    await fireEvent.press(ui.getByLabelText('Away team: Tigers'));
    await fireEvent.press(ui.getByLabelText('Schedule game'));

    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    // The spring-forward Sunday: 19:00 is CDT, UTC-5.
    expect(toUtcIso('2026-03-08', '19:00', 'America/Chicago')).toBe('2026-03-09T00:00:00.000Z');
    expect(insert.insert).toHaveBeenCalledWith({
      id: 'new-game-id',
      league_id: 'L',
      season_id: 'cur',
      home_team_id: 'home',
      away_team_id: 'away',
      scheduled_at: '2026-03-09T00:00:00.000Z',
      venue: 'Memorial Field',
      status: 'scheduled',
    });
  });
});

it('lists a name-only team among the choices and marks it', async () => {
  (useTeams as jest.Mock).mockReturnValue(
    ok([...TEAMS, { id: 'vis', name: 'Visitors', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null, kind: 'name_only' }])
  );
  const insert = chain({ data: null, error: null });
  from.mockReturnValue(insert);
  const ui = await show(<ScheduleGameRoute />);

  expect(ui.getAllByText('Name only').length).toBe(2);
  await fill(ui, { date: '2026-03-08', time: '19:00' });
  await fireEvent.press(ui.getByLabelText('Home team: Bears'));
  await fireEvent.press(ui.getByLabelText('Away team: Visitors'));
  await fireEvent.press(ui.getByLabelText('Schedule game'));
  await waitFor(() => expect(insert.insert).toHaveBeenCalled());
  expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({ home_team_id: 'home', away_team_id: 'vis' }));
});

it('adds a name-only team from the form and picks it for that side', async () => {
  const insert = chain({ data: null, error: null });
  from.mockReturnValue(insert);
  const ui = await show(<ScheduleGameRoute />);

  await fireEvent.press(ui.getAllByLabelText('New name-only team')[1]);
  await fireEvent.changeText(ui.getByLabelText('Team name'), '  Visitors ');
  await fireEvent.press(ui.getByLabelText('Add team'));

  await waitFor(() => expect(insert.insert).toHaveBeenCalled());
  expect(from).toHaveBeenCalledWith('teams');
  expect(insert.insert).toHaveBeenCalledWith({
    id: 'new-game-id',
    league_id: 'L',
    name: 'Visitors',
    kind: 'name_only',
  });
});

it('defaults to the current season, offers the other unarchived ones, and sends a pick', async () => {
  const insert = chain({ data: null, error: null });
  from.mockReturnValue(insert);
  const ui = await show(<ScheduleGameRoute />);

  expect(ui.getByLabelText('2026 Season').props.accessibilityState).toMatchObject({ selected: true });
  expect(ui.queryByLabelText('2025 Season')).toBeNull();
  await fireEvent.press(ui.getByLabelText('Fall 2026'));
  await fill(ui, { date: '2026-11-01', time: '19:00' });
  await fireEvent.press(ui.getByLabelText('Home team: Hawks'));
  await fireEvent.press(ui.getByLabelText('Away team: Bears'));
  await fireEvent.press(ui.getByLabelText('Schedule game'));

  await waitFor(() => expect(insert.insert).toHaveBeenCalled());
  expect(requireSeasonScope).not.toHaveBeenCalled();
  expect(insert.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      season_id: 'fall',
      home_team_id: 'hawks',
      away_team_id: 'home',
      // The fall-back Sunday: 19:00 is CST, UTC-6.
      scheduled_at: '2026-11-02T01:00:00.000Z',
      venue: null,
    })
  );
});

it('schedules from the month grid and the 12-hour controls at the league-local instant', async () => {
  const insert = chain({ data: null, error: null });
  from.mockReturnValue(insert);
  const ui = await show(<ScheduleGameRoute />);

  await pickDate(ui, '2026-11-12');
  expect(ui.getByLabelText('November 12, 2026').props.accessibilityState).toMatchObject({ selected: true });
  await fireEvent.press(ui.getByLabelText('Hour 7'));
  await fireEvent.press(ui.getByLabelText('Minute 30'));
  await fireEvent.press(ui.getByLabelText('Time of day PM'));
  await fireEvent.press(ui.getByLabelText('Home team: Bears'));
  await fireEvent.press(ui.getByLabelText('Away team: Tigers'));
  await fireEvent.press(ui.getByLabelText('Schedule game'));

  await waitFor(() => expect(insert.insert).toHaveBeenCalled());
  expect(insert.insert).toHaveBeenCalledWith(
    expect.objectContaining({ scheduled_at: toUtcIso('2026-11-12', '19:30', 'America/Chicago') })
  );
});

it('takes a minute that is not on the quarter hour, and 12 AM as midnight', async () => {
  const insert = chain({ data: null, error: null });
  from.mockReturnValue(insert);
  const ui = await show(<ScheduleGameRoute />);

  await fill(ui, { date: '2026-11-12', time: '00:07' });
  await fireEvent.press(ui.getByLabelText('Home team: Bears'));
  await fireEvent.press(ui.getByLabelText('Away team: Tigers'));
  await fireEvent.press(ui.getByLabelText('Schedule game'));

  await waitFor(() => expect(insert.insert).toHaveBeenCalled());
  expect(insert.insert).toHaveBeenCalledWith(
    expect.objectContaining({ scheduled_at: toUtcIso('2026-11-12', '00:07', 'America/Chicago') })
  );
});

it('validates inline and sends nothing until the form is right', async () => {
  const ui = await show(<ScheduleGameRoute />);

  await fireEvent.press(ui.getByLabelText('Home team: Bears'));
  await fireEvent.press(ui.getByLabelText('Away team: Bears'));
  await fireEvent.press(ui.getByLabelText('Schedule game'));

  // A new game opens on today's date, so only the time is missing.
  expect(ui.queryByText(DATE_MESSAGE)).toBeNull();
  expect(ui.getByText(TIME_MESSAGE)).toBeTruthy();
  expect(ui.getByText(SAME_TEAMS_MESSAGE)).toBeTruthy();
  expect(from).not.toHaveBeenCalled();

  // Fixing a field clears its message as you pick.
  await fill(ui, { time: '18:30' });
  expect(ui.queryByText(TIME_MESSAGE)).toBeNull();
  expect(ui.getByText(SAME_TEAMS_MESSAGE)).toBeTruthy();
});

it('shows friendly text, not the database message, when the insert is refused', async () => {
  from.mockReturnValue(chain({ data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }));
  const ui = await show(<ScheduleGameRoute />);
  await fill(ui, { date: '2026-03-08', time: '19:00' });
  await fireEvent.press(ui.getByLabelText('Home team: Bears'));
  await fireEvent.press(ui.getByLabelText('Away team: Tigers'));
  await fireEvent.press(ui.getByLabelText('Schedule game'));

  expect(await ui.findByText('Only owners can change the schedule.')).toBeTruthy();
  expect(ui.queryByText(/row-level security/)).toBeNull();
  expect(mockBack).not.toHaveBeenCalled();
});

it.each([0, 1])('offers "Create a team" when the league has %i team(s)', async (count) => {
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS.slice(0, count)));
  const ui = await show(<ScheduleGameRoute />);

  expect(ui.getByText('Add teams first')).toBeTruthy();
  await fireEvent.press(ui.getByText('Create a team'));
  expect(mockPush).toHaveBeenCalledWith('/games/new-team');
});

it('has a Cancel button in the header', async () => {
  const ui = await show(<ScheduleGameRoute />);
  await fireEvent.press(ui.getByLabelText('Cancel'));
  expect(mockBack).toHaveBeenCalled();
});

describe('editing (?gameId=)', () => {
  it("prefills the league-local date and time and saves a change", async () => {
    mockParams = { gameId: 'g1' };
    const update = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValue(update);
    const ui = await show(<ScheduleGameRoute />);

    expect(ui.getByLabelText('March 8, 2026').props.accessibilityState).toMatchObject({ selected: true });
    expect(ui.getByLabelText('Hour 7').props.accessibilityState).toMatchObject({ selected: true });
    expect(ui.getByLabelText('Minute 00').props.accessibilityState).toMatchObject({ selected: true });
    expect(ui.getByLabelText('Time of day PM').props.accessibilityState).toMatchObject({ selected: true });
    expect(ui.getByLabelText('Venue (optional)').props.value).toBe('Memorial Field');
    expect(ui.getByLabelText('Home team: Bears').props.accessibilityState).toMatchObject({ selected: true });
    await fill(ui, { time: '18:30' });
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(update.update).toHaveBeenCalledWith({
      scheduled_at: '2026-03-08T23:30:00.000Z',
      venue: 'Memorial Field',
      home_team_id: 'home',
      away_team_id: 'away',
      season_id: 'cur',
    });
    expect(update.eq).toHaveBeenCalledWith('status', 'scheduled');
  });

  it('shows an 18:00 game as 6, 00 and PM', async () => {
    mockParams = { gameId: 'g1' };
    (useGameTeams as jest.Mock).mockReturnValue(ok({ ...GAME, scheduledAt: '2026-03-08T23:00:00+00:00' }));
    const ui = await show(<ScheduleGameRoute />);

    expect(ui.getByLabelText('Hour 6').props.accessibilityState).toMatchObject({ selected: true });
    expect(ui.getByLabelText('Minute 00').props.accessibilityState).toMatchObject({ selected: true });
    expect(ui.getByLabelText('Time of day PM').props.accessibilityState).toMatchObject({ selected: true });
    expect(ui.getByLabelText('Time of day AM').props.accessibilityState).toMatchObject({ selected: false });
  });

  it('shows a 19:10 game with the minute in the field and no minute chip, and saves it', async () => {
    mockParams = { gameId: 'g1' };
    (useGameTeams as jest.Mock).mockReturnValue(ok({ ...GAME, scheduledAt: '2026-03-09T00:10:00+00:00' }));
    const update = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValue(update);
    const ui = await show(<ScheduleGameRoute />);

    expect(ui.getByLabelText('Other minute (0-59)').props.value).toBe('10');
    for (const m of ['00', '15', '30', '45']) {
      expect(ui.getByLabelText(`Minute ${m}`).props.accessibilityState).toMatchObject({ selected: false });
    }
    await fireEvent.press(ui.getByLabelText('Save'));
    await waitFor(() =>
      expect(update.update).toHaveBeenCalledWith(expect.objectContaining({ scheduled_at: '2026-03-09T00:10:00.000Z' }))
    );
  });

  it('ignores anything but digits typed in the other-minute field', async () => {
    mockParams = { gameId: 'g1' };
    const ui = await show(<ScheduleGameRoute />);
    const field = ui.getByLabelText('Other minute (0-59)');

    await fireEvent.changeText(field, '-5');
    expect(ui.getByLabelText('Other minute (0-59)').props.value).toBe('5');
    await fireEvent.changeText(ui.getByLabelText('Other minute (0-59)'), '1.');
    expect(ui.getByLabelText('Other minute (0-59)').props.value).toBe('1');
    await fireEvent.changeText(ui.getByLabelText('Other minute (0-59)'), 'ab');
    expect(ui.getByLabelText('Other minute (0-59)').props.value).toBe('');
  });

  it('clears the date and time to leave the game unscheduled', async () => {
    mockParams = { gameId: 'g1' };
    const update = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValue(update);
    const ui = await show(<ScheduleGameRoute />);

    await fireEvent.press(ui.getByLabelText('Clear date and time'));
    expect(ui.getByLabelText('March 8, 2026').props.accessibilityState).toMatchObject({ selected: false });
    expect(ui.getByLabelText('Hour 7').props.accessibilityState).toMatchObject({ selected: false });
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() => expect(update.update).toHaveBeenCalledWith(expect.objectContaining({ scheduled_at: null })));
  });

  it('keeps a game without a time unscheduled when its date and time stay blank', async () => {
    mockParams = { gameId: 'g1' };
    (useGameTeams as jest.Mock).mockReturnValue(ok({ ...GAME, scheduledAt: null }));
    const update = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValue(update);
    const ui = await show(<ScheduleGameRoute />);

    expect(ui.queryAllByRole('button', { selected: true })).toHaveLength(0);
    expect(ui.getByLabelText('Clear date and time')).toBeTruthy();
    expect(ui.getByText(/clear the date and time/)).toBeTruthy();
    await fill(ui, { venue: 'Riverside Park' });
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(update.update).toHaveBeenCalledWith(expect.objectContaining({ scheduled_at: null, venue: 'Riverside Park' }))
    );
    expect(ui.queryByText(DATE_MESSAGE)).toBeNull();
  });

  it('still needs both a date and a time once one of them is filled in', async () => {
    mockParams = { gameId: 'g1' };
    (useGameTeams as jest.Mock).mockReturnValue(ok({ ...GAME, scheduledAt: null }));
    const ui = await show(<ScheduleGameRoute />);
    await fill(ui, { time: '19:00' });
    await fireEvent.press(ui.getByLabelText('Save'));
    expect(ui.getByText(DATE_MESSAGE)).toBeTruthy();
    expect(from).not.toHaveBeenCalled();
  });

  it('says in plain words that a game with lineups cannot change teams', async () => {
    mockParams = { gameId: 'g1' };
    from.mockReturnValue(
      chain({ data: null, error: { code: '55000', message: 'game g1 has lineups; clear them before changing its teams' } })
    );
    const ui = await show(<ScheduleGameRoute />);
    await fireEvent.press(ui.getByLabelText('Away team: Hawks'));
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(await ui.findByText(LINEUPS_TEAM_CHANGE_MESSAGE)).toBeTruthy();
    expect(ui.queryByText(/clear them before/)).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('only corrects the time and venue of a final game', async () => {
    mockParams = { gameId: 'g1' };
    (useGameTeams as jest.Mock).mockReturnValue(ok({ ...GAME, status: 'final' }));
    const update = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValue(update);
    const ui = await show(<ScheduleGameRoute />);

    expect(ui.queryByLabelText('Home team: Bears')).toBeNull();
    expect(ui.queryByLabelText('2026 Season')).toBeNull();
    expect(ui.getByText('Tigers at Bears')).toBeTruthy();
    await fill(ui, { venue: 'Riverside Park' });
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(update.update).toHaveBeenCalledWith({ scheduled_at: '2026-03-09T00:00:00.000Z', venue: 'Riverside Park' })
    );
  });

  it('reschedules a postponed game from the game screen', async () => {
    mockParams = { id: 'g1', reschedule: '1' };
    (useGameTeams as jest.Mock).mockReturnValue(ok({ ...GAME, status: 'postponed' }));
    const update = chain({ data: [{ id: 'g1' }], error: null });
    from.mockReturnValue(update);
    const ui = await show(<GameScheduleRoute />);

    await fill(ui, { date: '2026-03-15' });
    await fireEvent.press(ui.getByLabelText('Reschedule'));

    await waitFor(() =>
      expect(update.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'scheduled', scheduled_at: '2026-03-16T00:00:00.000Z' })
      )
    );
    expect(update.eq).toHaveBeenCalledWith('status', 'postponed');
  });

  it('says so when a game to reschedule is no longer postponed', async () => {
    mockParams = { id: 'g1', reschedule: '1' };
    const ui = await show(<GameScheduleRoute />);
    expect(ui.getByText('This game is no longer postponed')).toBeTruthy();
    expect(ui.queryByLabelText('Reschedule')).toBeNull();
  });

  it('shows a game of another league as not editable here', async () => {
    mockParams = { gameId: 'g1' };
    (useGameTeams as jest.Mock).mockReturnValue(ok({ ...GAME, leagueId: 'other' }));
    const ui = await show(<ScheduleGameRoute />);
    expect(ui.getByText('This game belongs to another league')).toBeTruthy();
    expect(ui.queryByLabelText('Save')).toBeNull();
  });

  it('shows a notice to a viewer on the game screen route too', async () => {
    as('viewer');
    mockParams = { id: 'g1' };
    const ui = await show(<GameScheduleRoute />);
    expect(ui.getByText("You can't schedule games")).toBeTruthy();
  });
});

it("explains a league zone this device can't use instead of showing the form", async () => {
  (useLeagueDetails as jest.Mock).mockReturnValue(ok({ id: 'L', name: 'Sunday League', timezone: 'Mars/Olympus' }));
  const ui = await show(<ScheduleGameRoute />);
  expect(ui.getByText(/can't show times in the league's time zone/)).toBeTruthy();
  expect(ui.queryByLabelText('Previous month')).toBeNull();
});

it("keeps an edited game's archived season on offer, marked archived", async () => {
  mockParams = { gameId: 'g1' };
  (useGameTeams as jest.Mock).mockReturnValue(ok({ ...GAME, seasonId: 'old' }));
  const ui = await show(<ScheduleGameRoute />);
  expect(ui.getByLabelText('2025 Season (archived)').props.accessibilityState).toMatchObject({ selected: true });
  expect(ui.getByLabelText('2026 Season').props.accessibilityState).toMatchObject({ selected: false });
});
