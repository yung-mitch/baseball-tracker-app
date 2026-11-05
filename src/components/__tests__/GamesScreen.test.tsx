import { fireEvent, render, within } from '@testing-library/react-native';
import { SectionList } from 'react-native';

import GamesScreen from '@/app/(tabs)/games/index';
import type { GameListItem } from '@/lib/games-api';
import { useGames } from '@/lib/games-api';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { useSeasons } from '@/lib/seasons-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  // Renders the header buttons so the "+" gate can be asserted.
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => React.ReactNode } }) => {
      const React = jest.requireActual<typeof import('react')>('react');
      return React.createElement(React.Fragment, null, options?.headerRight?.());
    },
  },
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/games-api', () => ({ ...jest.requireActual('@/lib/games-api'), useGames: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/seasons-api', () => ({ useSeasons: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn() }));

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
const ok = (data: unknown) => ({ isPending: false, isError: false, data, error: null, refetch: jest.fn(), isRefetching: false });
const zone = (timezone: string) =>
  (useLeagueDetails as jest.Mock).mockReturnValue(ok({ id: 'L', name: 'Sunday League', timezone }));

const LOOK = {
  bears: { name: 'Bears', abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null },
  tigers: { name: 'Tigers', abbreviation: null, primaryColor: null, secondaryColor: null },
  hawks: { name: 'Hawks', abbreviation: 'HAW', primaryColor: null, secondaryColor: null },
};

function game(
  id: string,
  away: keyof typeof LOOK,
  home: keyof typeof LOOK,
  scheduledAt: string | null,
  status = 'scheduled',
  venue: string | null = null
): GameListItem {
  return {
    id,
    status,
    scheduledAt,
    createdAt: '2026-01-01T00:00:00Z',
    homeTeamId: home,
    awayTeamId: away,
    homeName: LOOK[home].name,
    awayName: LOOK[away].name,
    homeTeam: LOOK[home],
    awayTeam: LOOK[away],
    venue,
    forfeitWinnerTeamId: null,
    seasonId: 's1',
  };
}

const GAMES = [
  game('g1', 'tigers', 'bears', '2026-03-09T00:00:00Z', 'scheduled', 'Memorial Field'), // Sun Mar 8, 7 PM in Chicago
  game('g2', 'hawks', 'tigers', '2026-03-08T15:00:00Z', 'postponed'), // Sun Mar 8, 10 AM
  game('g3', 'bears', 'hawks', '2026-03-10T01:00:00Z', 'in_progress'), // Mon Mar 9, 8 PM
  game('g4', 'tigers', 'hawks', null, 'cancelled'),
];

const SEASONS = [
  { id: 's1', name: '2026', startsOn: null, endsOn: null, isCurrent: true, archivedAt: null },
  { id: 's0', name: '2025', startsOn: null, endsOn: null, isCurrent: false, archivedAt: '2025-12-01T00:00:00Z' },
];

beforeEach(() => {
  jest.clearAllMocks();
  (useGames as jest.Mock).mockReturnValue(ok(GAMES));
  (useCurrentSeason as jest.Mock).mockReturnValue({ ...ok({ id: 's1', name: '2026', leagueId: 'L' }), isSuccess: true });
  (useSeasons as jest.Mock).mockReturnValue(ok(SEASONS));
  (useTeams as jest.Mock).mockReturnValue(ok(['bears', 'tigers', 'hawks'].map((id) => ({ id }))));
  zone('America/Chicago');
  as('viewer');
});

const headers = (ui: Awaited<ReturnType<typeof render>>) => ui.getAllByRole('header').map((h) => within(h).getByText(/./).props.children);
const rows = (ui: Awaited<ReturnType<typeof render>>) =>
  ui.getAllByLabelText(/ at /).map((r) => r.props.accessibilityLabel as string);

it('pins live games under "Live now", then groups the rest by local date, unscheduled last', async () => {
  const ui = await render(<GamesScreen />);

  expect(headers(ui)).toEqual(['Live now', 'Sun, Mar 8, 2026', 'Unscheduled']);
  expect(rows(ui)).toEqual([
    'Bears at Hawks, In progress, 8:00 PM',
    'Hawks at Tigers, Postponed, 10:00 AM',
    'Tigers at Bears, Scheduled, 7:00 PM, Memorial Field',
    'Tigers at Hawks, Cancelled, Unscheduled',
  ]);
  // The compact row: the hour over AM/PM, and the venue under the teams.
  const row = ui.getByLabelText(/^Tigers at Bears/);
  expect(within(row).getByText('7:00')).toBeTruthy();
  expect(within(row).getByText('PM')).toBeTruthy();
  expect(within(row).getByText('Memorial Field')).toBeTruthy();
});

it("shows a league in another zone its own dates and times, whatever the device's zone", async () => {
  zone('Asia/Tokyo');
  const ui = await render(<GamesScreen />);

  expect(headers(ui)).toEqual(['Live now', 'Mon, Mar 9, 2026', 'Unscheduled']);
  expect(rows(ui)[2]).toBe('Tigers at Bears, Scheduled, 9:00 AM, Memorial Field');
});

it('shows each game with both badges and a status chip', async () => {
  const ui = await render(<GamesScreen />);
  const row = ui.getByLabelText(/^Hawks at Tigers/);

  expect(within(row).getByText('HAW', { includeHiddenElements: true })).toBeTruthy();
  expect(within(row).getByText('TIG', { includeHiddenElements: true })).toBeTruthy();
  expect(within(row).getByText('Postponed')).toBeTruthy();
});

it('filters by team, and clears the filter', async () => {
  const ui = await render(<GamesScreen />);
  expect(ui.getByLabelText('Filters')).toBeTruthy();
  expect(ui.queryByLabelText('Team')).toBeNull();

  await fireEvent.press(ui.getByLabelText('Filters'));
  await fireEvent.press(ui.getByLabelText('Bears'));
  expect(ui.getByLabelText('Filters · 1')).toBeTruthy();
  await fireEvent.press(ui.getByLabelText('Done'));
  expect(ui.queryByLabelText('Team')).toBeNull();
  expect(rows(ui)).toEqual([
    'Bears at Hawks, In progress, 8:00 PM',
    'Tigers at Bears, Scheduled, 7:00 PM, Memorial Field',
  ]);
  expect(headers(ui)).toEqual(['Live now', 'Sun, Mar 8, 2026']);

  await fireEvent.press(ui.getByLabelText(/^Filters/));
  await fireEvent.press(ui.getByLabelText('Bears'));
  expect(rows(ui)).toHaveLength(4);
  expect(ui.getByLabelText('Filters')).toBeTruthy();
});

it('opens a game', async () => {
  const ui = await render(<GamesScreen />);
  await fireEvent.press(ui.getByLabelText(/^Tigers at Bears/));
  expect(mockPush).toHaveBeenCalledWith('/game/g1');
});

describe('as viewer', () => {
  it('has no "+"', async () => {
    as('viewer');
    const ui = await render(<GamesScreen />);
    expect(ui.queryByLabelText('New game')).toBeNull();
    expect(ui.queryByText('Schedule a game')).toBeNull();
  });
});

describe('as scorer', () => {
  it('offers "Start an ad-hoc game" from "+", and no "Schedule a game"', async () => {
    as('scorer');
    const ui = await render(<GamesScreen />);
    await fireEvent.press(ui.getByLabelText('New game'));
    expect(ui.queryByLabelText('Schedule a game')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Start an ad-hoc game'));
    expect(mockPush).toHaveBeenLastCalledWith('/new-game/teams');
  });
});

describe('the View only badge', () => {
  it('shows in the header for a league viewer', async () => {
    as('viewer');
    const ui = await render(<GamesScreen />);
    expect(ui.getByLabelText('View only')).toBeTruthy();
  });

  it.each(['originalOwner', 'owner', 'scorer'] as const)(
    'does not show for %s',
    async (persona) => {
      as(persona);
      const ui = await render(<GamesScreen />);
      expect(ui.queryByLabelText('View only')).toBeNull();
    }
  );
});

describe.each(['originalOwner', 'owner'] as const)('as %s', (persona) => {
  it('offers "Schedule a game" and "Start an ad-hoc game" from "+"', async () => {
    as(persona);
    const ui = await render(<GamesScreen />);
    expect(ui.queryByText('Schedule a game')).toBeNull();

    await fireEvent.press(ui.getByLabelText('New game'));
    await fireEvent.press(ui.getByLabelText('Schedule a game'));
    expect(mockPush).toHaveBeenLastCalledWith('/games/schedule-game');

    await fireEvent.press(ui.getByLabelText('New game'));
    await fireEvent.press(ui.getByLabelText('Start an ad-hoc game'));
    expect(mockPush).toHaveBeenLastCalledWith('/new-game/teams');
  });
});

it('closes the "+" menu without going anywhere', async () => {
  as('owner');
  const ui = await render(<GamesScreen />);
  await fireEvent.press(ui.getByLabelText('New game'));
  await fireEvent.press(ui.getByLabelText('Close'));
  expect(ui.queryByText('Schedule a game')).toBeNull();
  expect(mockPush).not.toHaveBeenCalled();
});

it('shows fixed text, not the raw error, when the games cannot be loaded', async () => {
  (useGames as jest.Mock).mockReturnValue({
    isPending: false,
    isError: true,
    data: undefined,
    error: new Error('JWT expired at 12:00'),
    refetch: jest.fn(),
    isRefetching: false,
  });
  const ui = await render(<GamesScreen />);
  expect(ui.getByText("Couldn't load the games.")).toBeTruthy();
  expect(ui.queryByText(/JWT/)).toBeNull();
});

it("waits for the league's time zone before placing games on dates", async () => {
  (useLeagueDetails as jest.Mock).mockReturnValue({ isPending: true, isError: false, data: undefined, refetch: jest.fn() });
  const ui = await render(<GamesScreen />);
  expect(ui.queryByLabelText(/ at /)).toBeNull();
});

it("offers a retry when the league's time zone cannot be loaded", async () => {
  const refetch = jest.fn();
  (useLeagueDetails as jest.Mock).mockReturnValue({
    isPending: false,
    isError: true,
    data: undefined,
    error: new Error('boom'),
    refetch,
  });
  const ui = await render(<GamesScreen />);
  expect(ui.getByText("Couldn't load the league's time zone.")).toBeTruthy();
  await fireEvent.press(ui.getByLabelText('Try again'));
  expect(refetch).toHaveBeenCalled();
});

it("still lists every game, without times, under a banner when this device can't use the league's zone", async () => {
  zone('Mars/Olympus');
  const ui = await render(<GamesScreen />);

  expect(ui.getByText(/can't show times in the league's time zone \(Mars\/Olympus\)/)).toBeTruthy();
  expect(headers(ui)).toEqual(['Live now', 'All games']);
  expect(rows(ui)).toEqual([
    'Bears at Hawks, In progress',
    'Hawks at Tigers, Postponed',
    'Tigers at Bears, Scheduled, Memorial Field',
    'Tigers at Hawks, Cancelled, Unscheduled',
  ]);
  expect(ui.queryByText(/PM|AM/)).toBeNull();

  // The live game can still be opened, so it can still be scored.
  await fireEvent.press(ui.getByLabelText(/^Bears at Hawks/));
  expect(mockPush).toHaveBeenCalledWith('/game/g3');
});

describe('where the list opens', () => {
  const NOT_LIVE = [
    game('past', 'tigers', 'bears', '2026-03-08T01:00:00Z'), // Sat Mar 7 in Chicago
    game('next', 'hawks', 'tigers', '2026-03-10T01:00:00Z'), // Mon Mar 9
    game('later', 'bears', 'hawks', '2026-03-12T01:00:00Z'), // Wed Mar 11
  ];
  let scroll: jest.SpyInstance;

  beforeEach(() => {
    // Only Date is faked, so "today" is 2026-03-09 in Chicago; timers stay real.
    jest.useFakeTimers({
      now: new Date('2026-03-09T18:00:00Z'),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
        'queueMicrotask', 'nextTick', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
        'cancelIdleCallback', 'performance', 'hrtime'],
    });
    scroll = jest.spyOn(SectionList.prototype, 'scrollToLocation').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    scroll.mockRestore();
  });

  it("opens at the first section dated today or later in the league's zone", async () => {
    (useGames as jest.Mock).mockReturnValue(ok(NOT_LIVE));
    const ui = await render(<GamesScreen />);
    expect(headers(ui)).toEqual(['Sat, Mar 7, 2026', 'Mon, Mar 9, 2026', 'Wed, Mar 11, 2026']);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ sectionIndex: 1, itemIndex: 0 }));

    // A filter change later does not jump the list again.
    await fireEvent.press(ui.getByLabelText(/^Filters/));
    await fireEvent.press(ui.getByLabelText('Hawks'));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it('opens at the first upcoming section again when the season changes', async () => {
    as('owner');
    (useGames as jest.Mock).mockReturnValue(ok(NOT_LIVE));
    const ui = await render(<GamesScreen />);
    expect(scroll).toHaveBeenCalledTimes(1);

    (useGames as jest.Mock).mockReturnValue(ok([game('past0', 'hawks', 'bears', '2026-03-01T01:00:00Z'), NOT_LIVE[1]]));
    await fireEvent.press(ui.getByLabelText(/^Filters/));
    await fireEvent.press(ui.getByLabelText('2025 (archived)'));
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith(expect.objectContaining({ sectionIndex: 1, itemIndex: 0 }));
  });

  it('stays at the top while a game is live', async () => {
    await render(<GamesScreen />);
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe('the season', () => {
  it.each(['viewer', 'scorer'] as const)(
    'shows a %s the current season only, with no season picker',
    async (persona) => {
      as(persona);
      const ui = await render(<GamesScreen />);
      expect(useGames).toHaveBeenLastCalledWith('s1', { enabled: true });
      expect(ui.queryByLabelText('Season')).toBeNull();
      expect(ui.queryByLabelText('2025 (archived)')).toBeNull();
    }
  );

  it.each(['owner', 'originalOwner'] as const)(
    'lets a %s pick any season, the current one first',
    async (persona) => {
      as(persona);
      const ui = await render(<GamesScreen />);
      expect(useGames).toHaveBeenLastCalledWith('s1', { enabled: true });
      expect(ui.queryByLabelText('Season')).toBeNull();
      expect(ui.getByLabelText('Filters')).toBeTruthy();
      await fireEvent.press(ui.getByLabelText('Filters'));
      expect(ui.getByLabelText('Season').props.accessibilityRole).toBe('radiogroup');
      expect(ui.getByLabelText('2026 (current)').props.accessibilityState).toMatchObject({ selected: true });

      await fireEvent.press(ui.getByLabelText('2025 (archived)'));
      expect(useGames).toHaveBeenLastCalledWith('s0', { enabled: true });
      expect(ui.getByLabelText('2025 (archived)').props.accessibilityState).toMatchObject({ selected: true });
      await fireEvent.press(ui.getByLabelText('Done'));
      expect(ui.getByLabelText('Filters · 1')).toBeTruthy();
    }
  );

  it('says so when a past season has no games, and keeps the picker', async () => {
    as('owner');
    const ui = await render(<GamesScreen />);
    (useGames as jest.Mock).mockReturnValue(ok([]));
    await fireEvent.press(ui.getByLabelText(/^Filters/));
    await fireEvent.press(ui.getByLabelText('2025 (archived)'));
    expect(ui.getByText('No games this season')).toBeTruthy();
    expect(ui.queryByText('Schedule your first game')).toBeNull();
    expect(ui.getByLabelText('2026 (current)')).toBeTruthy();
  });

  it('waits for the current season before loading games', async () => {
    (useCurrentSeason as jest.Mock).mockReturnValue({ isPending: true, isError: false, isSuccess: false, data: undefined });
    (useGames as jest.Mock).mockReturnValue({ isPending: true, isError: false, data: undefined, refetch: jest.fn() });
    const ui = await render(<GamesScreen />);
    expect(useGames).toHaveBeenLastCalledWith(null, { enabled: false });
    expect(ui.getByLabelText('Loading')).toBeTruthy();
  });

  it('lists every season when the league has no current season', async () => {
    (useCurrentSeason as jest.Mock).mockReturnValue({ ...ok(null), isSuccess: true });
    await render(<GamesScreen />);
    expect(useGames).toHaveBeenLastCalledWith(null, { enabled: true });
  });

  it('explains a failed current-season load with a retry', async () => {
    const refetch = jest.fn();
    (useCurrentSeason as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      isSuccess: false,
      data: undefined,
      error: { code: '', message: 'TypeError: Network request failed' },
      refetch,
    });
    const ui = await render(<GamesScreen />);
    expect(ui.getByText("Couldn't load the current season.")).toBeTruthy();
    expect(ui.queryByText(/Network request failed/)).toBeNull();
    await fireEvent.press(ui.getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });
});

describe('the season calendar', () => {
  beforeEach(() => {
    // Only Date is faked, so "today" is 2026-03-09 in Chicago and the calendar opens on March.
    jest.useFakeTimers({
      now: new Date('2026-03-09T18:00:00Z'),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
        'queueMicrotask', 'nextTick', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
        'cancelIdleCallback', 'performance', 'hrtime'],
    });
  });
  afterEach(() => jest.useRealTimers());

  it('shows the month grid with game days marked, and lists a pressed day with its games', async () => {
    const ui = await render(<GamesScreen />);
    await fireEvent.press(ui.getByLabelText('Calendar'));

    expect(ui.getByText('March 2026')).toBeTruthy();
    expect(ui.getByLabelText('March 8, 2026, games')).toBeTruthy();
    expect(ui.getByLabelText('March 9, 2026, games')).toBeTruthy();
    expect(ui.getByLabelText('March 10, 2026')).toBeTruthy();
    expect(ui.queryByLabelText(/ at /)).toBeNull();

    await fireEvent.press(ui.getByLabelText('March 8, 2026, games'));
    expect(rows(ui)).toEqual([
      'Hawks at Tigers, Postponed, 10:00 AM',
      'Tigers at Bears, Scheduled, 7:00 PM, Memorial Field',
    ]);
    await fireEvent.press(ui.getByLabelText(/^Tigers at Bears/));
    expect(mockPush).toHaveBeenCalledWith('/game/g1');
  });

  it('says so for a day without games, and goes back to the list', async () => {
    const ui = await render(<GamesScreen />);
    await fireEvent.press(ui.getByLabelText('Calendar'));
    await fireEvent.press(ui.getByLabelText('March 10, 2026'));
    expect(ui.getByText('No games this day')).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('List'));
    expect(ui.queryByText('March 2026')).toBeNull();
    expect(rows(ui)).toHaveLength(4);
  });

  it("opens on the first game's month when every game is still to come", async () => {
    (useGames as jest.Mock).mockReturnValue(ok([game('far', 'hawks', 'bears', '2027-03-02T18:00:00Z')]));
    const ui = await render(<GamesScreen />);
    await fireEvent.press(ui.getByLabelText('Calendar'));
    expect(ui.getByText('March 2027')).toBeTruthy();
  });

  it('shares the team filter with the list', async () => {
    const ui = await render(<GamesScreen />);
    await fireEvent.press(ui.getByLabelText('Calendar'));
    await fireEvent.press(ui.getByLabelText('Filters'));
    await fireEvent.press(ui.getByLabelText('Hawks'));
    await fireEvent.press(ui.getByLabelText('Done'));
    // Hawks play g2 (Mar 8), g3 (Mar 9) and g4; not g1 alone, so Mar 8 stays marked via g2.
    expect(ui.getByLabelText('March 9, 2026, games')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('List'));
    expect(ui.getByLabelText('Filters · 1')).toBeTruthy();
    expect(rows(ui)).toHaveLength(3);
  });

  it("unmarks a day whose only games are another team's", async () => {
    const ui = await render(<GamesScreen />);
    await fireEvent.press(ui.getByLabelText('Calendar'));
    expect(ui.getByLabelText('March 9, 2026, games')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Filters'));
    await fireEvent.press(ui.getByLabelText('Tigers'));
    await fireEvent.press(ui.getByLabelText('Done'));
    // Mar 9 has only Bears v Hawks; Mar 8 has Tigers games.
    expect(ui.queryByLabelText('March 9, 2026, games')).toBeNull();
    expect(ui.getByLabelText('March 9, 2026')).toBeTruthy();
    expect(ui.getByLabelText('March 8, 2026, games')).toBeTruthy();
  });

  it("explains when this device can't use the league's zone", async () => {
    zone('Mars/Olympus');
    const ui = await render(<GamesScreen />);
    await fireEvent.press(ui.getByLabelText('Calendar'));
    expect(ui.getByText(/can't show times in the league's time zone/)).toBeTruthy();
  });
});

describe('the team a member starts on', () => {
  const withMyTeam = (myTeamId: string | null) => {
    const ctx = leagueContext('viewer');
    (useLeague as jest.Mock).mockReturnValue({ ...ctx, activeLeague: { ...ctx.activeLeague, myTeamId } });
  };

  it('is their team in the list, shown as one filter on', async () => {
    withMyTeam('bears');
    const ui = await render(<GamesScreen />);
    expect(ui.getByLabelText('Filters · 1')).toBeTruthy();
    expect(rows(ui)).toEqual([
      'Bears at Hawks, In progress, 8:00 PM',
      'Tigers at Bears, Scheduled, 7:00 PM, Memorial Field',
    ]);
  });

  it('can be cleared to every team', async () => {
    withMyTeam('bears');
    const ui = await render(<GamesScreen />);
    await fireEvent.press(ui.getByLabelText('Filters · 1'));
    await fireEvent.press(ui.getByLabelText('Bears'));
    expect(ui.getByLabelText('Filters')).toBeTruthy();
    expect(rows(ui)).toHaveLength(4);
  });

  it('is the same in the calendar', async () => {
    withMyTeam('tigers');
    const ui = await render(<GamesScreen />);
    await fireEvent.press(ui.getByLabelText('Calendar'));
    expect(ui.getByLabelText('Filters · 1')).toBeTruthy();
    // Mar 9 has only Bears v Hawks, so it is not a Tigers game day.
    expect(ui.queryByLabelText('March 9, 2026, games')).toBeNull();
    expect(ui.getByLabelText('March 8, 2026, games')).toBeTruthy();
  });

  it('is every team for a member without one, or whose team is gone', async () => {
    for (const mine of [null, 'deleted-team']) {
      withMyTeam(mine);
      const ui = await render(<GamesScreen />);
      expect(ui.getByLabelText('Filters')).toBeTruthy();
      expect(rows(ui)).toHaveLength(4);
      ui.unmount();
    }
  });
});
