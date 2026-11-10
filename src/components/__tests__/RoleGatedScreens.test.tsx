import { fireEvent, render } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import GamesScreen from '@/app/(tabs)/games/index';
import RostersScreen from '@/app/(tabs)/rosters/index';
import NewGameTeamsScreen from '@/app/new-game/teams';
import NewPlayerScreen from '@/app/(tabs)/rosters/new-player';
import NewTeamScreen from '@/app/(tabs)/rosters/new-team';
import TeamScreen from '@/app/(tabs)/rosters/team/[id]';
import { LineupEditor } from '@/components/lineup-editor';
import { useDefaultLineup } from '@/lib/default-lineup-api';
import { useGames } from '@/lib/games-api';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { emptyDraft } from '@/lib/lineup';
import { useNewGame } from '@/lib/new-game-store';
import { useCreatePlayer, useCreateTeam, usePlayers, useTeamRoster, useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { useSeasons } from '@/lib/seasons-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string> = { id: 'home', teamId: 'home' };

jest.mock('expo-router', () => ({
  // Renders the header buttons so the "+" gate and the Players link can be asserted.
  Stack: {
    Screen: ({ options }: { options?: { headerLeft?: () => React.ReactNode; headerRight?: () => React.ReactNode } }) => {
      const React = jest.requireActual<typeof import('react')>('react');
      return React.createElement(React.Fragment, null, options?.headerLeft?.(), options?.headerRight?.());
    },
  },
  useLocalSearchParams: () => mockParams,
  // A form opened from another screen: its stack has history, so Back goes back.
  useNavigation: () => ({ getState: () => ({ type: 'stack', index: 1 }), getParent: () => undefined }),
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
    replace: mockReplace,
    canGoBack: () => true,
  }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/games-api', () => ({
  ...jest.requireActual('@/lib/games-api'),
  useGames: jest.fn(),
}));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  useTeams: jest.fn(),
  usePlayers: jest.fn(),
  useTeamRoster: jest.fn(),
  useCreateTeam: jest.fn(),
  useCreatePlayer: jest.fn(),
}));
jest.mock('@/lib/game-api', () => ({
  ...jest.requireActual('@/lib/game-api'),
  useLightRoster: jest.fn().mockReturnValue({ isPending: false, isError: false, data: [], refetch: jest.fn() }),
}));
jest.mock('@/lib/default-lineup-api', () => ({ useDefaultLineup: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn() }));
jest.mock('@/lib/new-game-store', () => ({ ...jest.requireActual('@/lib/new-game-store'), useNewGame: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/seasons-api', () => ({ useSeasons: jest.fn() }));

const as = (persona: PersonaName) =>
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

const TEAMS = [
  { id: 'home', name: 'Bears', shortName: 'BRS', abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null, kind: 'rostered' },
  { id: 'away', name: 'Tigers', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null, kind: 'rostered' },
];

const GAME = {
  id: 'g1',
  status: 'in_progress',
  scheduledAt: null,
  createdAt: '2026-10-01T12:00:00Z',
  homeTeamId: 'home',
  awayTeamId: 'away',
  venue: null,
  forfeitWinnerTeamId: null,
  seasonId: 'cur',
  homeName: 'Bears',
  awayName: 'Tigers',
  homeTeam: { name: 'Bears', abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: null, kind: 'rostered' },
  awayTeam: { name: 'Tigers', abbreviation: null, primaryColor: null, secondaryColor: null },
};

const ok = (data: unknown) => ({
  isPending: false,
  isError: false,
  data,
  refetch: jest.fn(),
  isRefetching: false,
});

/** A viewer, and the team_admin of the team that does not score. */
const NON_STAFF = ['viewer'] as const;
/** League staff. */
const STAFF = ['owner', 'originalOwner'] as const;

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'home', teamId: 'home' };
  (useGames as jest.Mock).mockReturnValue(ok([GAME]));
  (useDefaultLineup as jest.Mock).mockReturnValue(ok(null));
  (useLeagueDetails as jest.Mock).mockReturnValue(ok({ id: 'L', name: 'Sunday League', timezone: 'America/Chicago' }));
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  const roster = [
    {
      entryId: 'e1',
      playerId: 'p1',
      firstName: 'Ann',
      lastName: 'Ace',
      jerseyNumber: '7',
      primaryPosition: 'SS',
      bats: null,
      throws: null,
      teamId: 'home',
      seasonId: 'cur',
      active: true,
      activeElsewhere: false,
    },
  ];
  (usePlayers as jest.Mock).mockReturnValue(ok(roster));
  (useTeamRoster as jest.Mock).mockReturnValue(ok(roster));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 'cur', name: '2026 Season', leagueId: 'L' }));
  (useSeasons as jest.Mock).mockReturnValue(ok([]));
  (useCreateTeam as jest.Mock).mockReturnValue({ mutateAsync: jest.fn(), isPending: false });
  (useCreatePlayer as jest.Mock).mockReturnValue({ mutateAsync: jest.fn(), isPending: false });
});

const show = (ui: ReactElement) => render(ui);

describe('Games tab', () => {
  it.each(NON_STAFF)('hides the New game button from a %s but lists the games', async (persona) => {
    as(persona);
    const { getByLabelText, queryByLabelText } = await show(<GamesScreen />);

    expect(queryByLabelText('New game')).toBeNull();
    expect(getByLabelText(/Tigers at Bears/)).toBeTruthy();
  });

  it.each(STAFF)('shows the New game button to a %s', async (persona) => {
    as(persona);
    const { getByLabelText } = await show(<GamesScreen />);

    await fireEvent.press(getByLabelText('New game'));
    await fireEvent.press(getByLabelText('Start an ad-hoc game'));
    expect(mockPush).toHaveBeenCalledWith('/new-game/teams');
  });

  it("shows both teams' badges in the list", async () => {
    as('viewer');
    const { getByText } = await show(<GamesScreen />);

    expect(getByText('TIG', { includeHiddenElements: true })).toBeTruthy();
    expect(getByText('BEA', { includeHiddenElements: true })).toBeTruthy();
  });

  it('opens a game for a viewer', async () => {
    as('viewer');
    const { getByLabelText } = await show(<GamesScreen />);

    await fireEvent.press(getByLabelText(/Tigers at Bears/));
    expect(mockPush).toHaveBeenCalledWith('/game/g1');
  });

  it.each(NON_STAFF)('shows an empty list to a %s without a way to add a game', async (persona) => {
    as(persona);
    (useGames as jest.Mock).mockReturnValue(ok([]));
    const { getByText, queryByLabelText, queryByText } = await show(<GamesScreen />);

    expect(getByText('No games yet')).toBeTruthy();
    expect(queryByText('Schedule your first game')).toBeNull();
    expect(queryByLabelText('New game')).toBeNull();
  });

  it('invites a commissioner to schedule or start the first game', async () => {
    as('owner');
    (useGames as jest.Mock).mockReturnValue(ok([]));
    const { getByText, getByLabelText } = await show(<GamesScreen />);

    expect(getByText('Schedule your first game')).toBeTruthy();
    await fireEvent.press(getByText('New game'));
    await fireEvent.press(getByLabelText('Schedule a game'));
    expect(mockPush).toHaveBeenCalledWith('/games/schedule-game');
  });
});

describe('a failed teams load', () => {
  const FRIENDLY = "Couldn't load the teams. Check your connection and try again.";
  const failed = (error: Error) =>
    (useTeams as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      error,
      data: undefined,
      refetch: jest.fn(),
    });

  it.each([
    ['Rosters tab', RostersScreen],
    ['team picker of a new game', NewGameTeamsScreen],
  ])('on the %s shows friendly text, never the raw message', async (_name, Screen) => {
    as('owner');
    (useNewGame as jest.Mock).mockReturnValue({
      homeTeamId: null,
      awayTeamId: null,
      homeName: '',
      awayName: '',
      setTeamId: jest.fn(),
      setName: jest.fn(),
    });
    failed(new Error('JWT expired: relation teams'));
    const { getByText, queryByText } = await show(<Screen />);

    expect(getByText(FRIENDLY)).toBeTruthy();
    expect(queryByText(/JWT/)).toBeNull();
  });
});

describe('Rosters tab', () => {
  it.each([...NON_STAFF, ...STAFF])('opens the player directory for a %s', async (persona) => {
    as(persona);
    const { getByLabelText } = await show(<RostersScreen />);

    await fireEvent.press(getByLabelText('All players'));
    expect(mockPush).toHaveBeenCalledWith('/rosters/players');
  });

  it.each(NON_STAFF)('hides New team from a %s but lists the teams', async (persona) => {
    as(persona);
    const { getByLabelText, queryByLabelText } = await show(<RostersScreen />);

    expect(queryByLabelText('New team')).toBeNull();
    expect(getByLabelText('Bears')).toBeTruthy();
  });

  it.each(STAFF)('shows New team to a %s', async (persona) => {
    as(persona);
    const { getByLabelText } = await show(<RostersScreen />);

    await fireEvent.press(getByLabelText('New team'));
    expect(mockPush).toHaveBeenCalledWith('/rosters/new-team');
  });

  it.each(NON_STAFF)('shows a %s an empty league without an add button', async (persona) => {
    as(persona);
    (useTeams as jest.Mock).mockReturnValue(ok([]));
    const { getByText, queryByText, queryByLabelText } = await show(<RostersScreen />);

    expect(getByText('No teams yet')).toBeTruthy();
    expect(queryByText('Add team')).toBeNull();
    expect(queryByLabelText('New team')).toBeNull();
  });

  it('marks a name-only team with a "Name only" badge', async () => {
    as('viewer');
    (useTeams as jest.Mock).mockReturnValue(
      ok([
        { id: 'a', name: 'Bears', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null, kind: 'rostered' },
        { id: 'b', name: 'Walk-ups', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null, kind: 'name_only' },
      ])
    );
    const { getAllByText } = await show(<RostersScreen />);

    expect(getAllByText('Name only')).toHaveLength(1);
  });

  it('invites a commissioner to add the first team', async () => {
    as('owner');
    (useTeams as jest.Mock).mockReturnValue(ok([]));
    const { getByText } = await show(<RostersScreen />);

    await fireEvent.press(getByText('Add team'));
    expect(mockPush).toHaveBeenCalledWith('/rosters/new-team');
  });
});

describe('Team screen', () => {
  it.each(NON_STAFF)('hides Add player from a %s but shows the roster', async (persona) => {
    as(persona);
    const { getByText, queryByLabelText } = await show(<TeamScreen />);

    expect(getByText('#7 Ann Ace · SS')).toBeTruthy();
    expect(queryByLabelText('Add player')).toBeNull();
  });

  it('hides Add player from the manager of a different team', async () => {
    as('viewer');
    mockParams = { id: 'home' };
    const { queryByLabelText } = await show(<TeamScreen />);

    expect(queryByLabelText('Add player')).toBeNull();
  });

  it.each(STAFF)('shows Add player to a %s', async (persona) => {
    as(persona);
    const { getByLabelText } = await show(<TeamScreen />);

    await fireEvent.press(getByLabelText('Add player'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/rosters/new-player',
      params: { teamId: 'home' },
    });
  });

  it.each(NON_STAFF)('shows a %s an empty roster without an add button', async (persona) => {
    as(persona);
    (useTeamRoster as jest.Mock).mockReturnValue(ok([]));
    const { getByText, queryByText } = await show(<TeamScreen />);

    expect(getByText('No players yet')).toBeTruthy();
    expect(queryByText('Add player')).toBeNull();
  });

  it('invites a commissioner to add the first player', async () => {
    as('owner');
    (useTeamRoster as jest.Mock).mockReturnValue(ok([]));
    const { getByText } = await show(<TeamScreen />);

    await fireEvent.press(getByText('Add player'));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/rosters/new-player',
      params: { teamId: 'home' },
    });
  });

  it.each(STAFF)(
    'shows a %s "Team not found", with no roster or Add player, for a team outside the active league',
    async (persona) => {
      as(persona);
      mockParams = { id: 'team-of-another-league' };
      const { getByText, queryByText, queryByLabelText } = await show(<TeamScreen />);

      expect(getByText('Team not found')).toBeTruthy();
      expect(queryByText('#7 Ann Ace · SS')).toBeNull();
      expect(queryByLabelText('Add player')).toBeNull();
    }
  );

  it('waits for the teams before showing the roster', async () => {
    as('owner');
    (useTeams as jest.Mock).mockReturnValue({ isPending: true, isError: false, data: undefined });
    const { getByLabelText, queryByLabelText } = await show(<TeamScreen />);

    expect(getByLabelText('Loading')).toBeTruthy();
    expect(queryByLabelText('Add player')).toBeNull();
  });

  it('offers a retry when the teams cannot be loaded', async () => {
    as('owner');
    const refetch = jest.fn();
    (useTeams as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the teams. offline'),
      data: undefined,
      refetch,
    });
    const { getByText, getByLabelText, queryByText } = await show(<TeamScreen />);

    // A code-less error that isn't marked friendly shows the screen's own text, not its message.
    expect(getByText('Could not load the teams.')).toBeTruthy();
    expect(queryByText(/offline/)).toBeNull();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it.each(['viewer', 'scorer'] as const)(
    'shows a %s the team and its staff link, without Edit or Edit staff',
    async (persona) => {
      as(persona);
      const { getByText, getByLabelText, queryByLabelText } = await show(<TeamScreen />);

      expect(getByText('Bears')).toBeTruthy();
      expect(queryByLabelText('Edit')).toBeNull();
      expect(queryByLabelText('Edit staff')).toBeNull();
      await fireEvent.press(getByLabelText('Coaching staff'));
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/rosters/team/[id]/staff',
        params: { id: 'home' },
      });
    }
  );

  it.each(STAFF)('shows Edit and Edit staff to a %s, on an empty roster too', async (persona) => {
    as(persona);
    (useTeamRoster as jest.Mock).mockReturnValue(ok([]));
    const { getByLabelText } = await show(<TeamScreen />);

    expect(getByLabelText('Edit')).toBeTruthy();
    expect(getByLabelText('Edit staff')).toBeTruthy();
  });

  it('keeps the team header above the error when the roster cannot be loaded', async () => {
    as('owner');
    mockParams = { id: 'away' };
    const refetch = jest.fn();
    (useTeamRoster as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the roster.'),
      data: undefined,
      refetch,
    });
    const { getByText, getByLabelText } = await show(<TeamScreen />);

    expect(getByText('Could not load the roster.')).toBeTruthy();
    expect(getByLabelText('Edit')).toBeTruthy();
    expect(getByLabelText('Edit staff')).toBeTruthy();
    await fireEvent.press(getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it('shows a viewer the Coaching staff link above a roster error', async () => {
    as('viewer');
    (useTeamRoster as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the roster.'),
      data: undefined,
      refetch: jest.fn(),
    });
    const { getByLabelText, queryByLabelText } = await show(<TeamScreen />);

    expect(getByLabelText('Coaching staff')).toBeTruthy();
    expect(queryByLabelText('Edit')).toBeNull();
  });

  it("shows the team's badge", async () => {
    as('viewer');
    const { getByText } = await show(<TeamScreen />);
    expect(getByText('BEA', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('New team and new player forms (deep links)', () => {
  it.each(NON_STAFF)('block a %s from the new team form', async (persona) => {
    as(persona);
    const { getByText, queryByLabelText } = await show(<NewTeamScreen />);

    expect(getByText("You can't add teams")).toBeTruthy();
    expect(queryByLabelText('Team name')).toBeNull();
    await fireEvent.press(getByText('Go back'));
    expect(mockBack).toHaveBeenCalled();
  });

  it.each(STAFF)('show the new team form to a %s', async (persona) => {
    as(persona);
    const { getByLabelText } = await show(<NewTeamScreen />);

    expect(getByLabelText('Team name')).toBeTruthy();
  });

  it.each(NON_STAFF)('block a %s from the new player form', async (persona) => {
    as(persona);
    const { getByText, queryByLabelText } = await show(<NewPlayerScreen />);

    expect(getByText("You can't add players")).toBeTruthy();
    expect(queryByLabelText('First name')).toBeNull();
  });

  it.each(STAFF)('show the new player form to a %s', async (persona) => {
    as(persona);
    const { getByLabelText } = await show(<NewPlayerScreen />);

    expect(getByLabelText('First name')).toBeTruthy();
  });

  it('shows the new player form to an owner only', async () => {
    as('owner');
    mockParams = { teamId: 'away' };
    const owner = await show(<NewPlayerScreen />);
    expect(owner.getByLabelText('First name')).toBeTruthy();
    await owner.unmount();

    as('scorer');
    const scorer = await show(<NewPlayerScreen />);
    expect(scorer.getByText("You can't add players")).toBeTruthy();
  });
});

describe('New-game lineup step', () => {
  const draftStore = (homeTeamId: string | null, awayTeamId: string | null) => ({
    homeTeamId,
    awayTeamId,
    homeName: '',
    awayName: '',
    homeSlots: 9,
    awaySlots: 9,
    homeLineup: emptyDraft(),
    awayLineup: emptyDraft(),
    setLineup: jest.fn(),
  });

  beforeEach(() => {
    (useNewGame as jest.Mock).mockReturnValue(draftStore('home', 'away'));
  });

  it.each(['home', 'away'] as const)('blocks a viewer from the %s lineup', async (side) => {
    as('viewer');
    const { getByText, queryByLabelText } = await show(
      <LineupEditor side={side} nextHref="/new-game/confirm" />
    );

    expect(getByText("You can't edit this lineup")).toBeTruthy();
    expect(queryByLabelText('Batting slot 1')).toBeNull();
    expect(queryByLabelText('Add player')).toBeNull();
  });

  it('lets a scorer edit both lineups, without adding players', async () => {
    as('scorer');
    for (const side of ['home', 'away'] as const) {
      const utils = await show(<LineupEditor side={side} nextHref="/new-game/confirm" />);
      expect(utils.getByLabelText('Batting slot 1')).toBeTruthy();
      expect(utils.queryByLabelText('Add player')).toBeNull();
      await utils.unmount();
    }
  });

  it.each(STAFF)('lets a %s edit both lineups and add players', async (persona) => {
    as(persona);
    for (const side of ['home', 'away'] as const) {
      const utils = await show(<LineupEditor side={side} nextHref="/new-game/confirm" />);
      expect(utils.getByLabelText('Batting slot 1')).toBeTruthy();
      await fireEvent.press(utils.getByLabelText('Add player'));
      expect(mockPush).toHaveBeenLastCalledWith({
        pathname: '/new-game/new-player',
        params: { teamId: side },
      });
      await utils.unmount();
    }
  });

  it('keeps Add player in the slot actions row, beside Add extra hitter', async () => {
    as('owner');
    const { getByLabelText, queryByLabelText, getByText } = await show(<LineupEditor side="home" nextHref="/new-game/confirm" />);

    const row = getByLabelText('Add extra hitter').parent;
    expect(row).toBeTruthy();
    expect(queryByLabelText('Remove last extra hitter')).toBeNull();
    expect(getByText("Extra hitters bat but don't field (DH or EH).")).toBeTruthy();
    expect(getByLabelText('Add player').parent).toBe(row);
  });

  describe('Use default lineup', () => {
    const DEFAULT = [
      { player_id: 'p1', fielding_position: 'SS' },
      { player_id: 'gone', fielding_position: 'P' },
    ];

    it('fills the draft from the default when pressed, skipping players off the roster', async () => {
      as('scorer');
      (useDefaultLineup as jest.Mock).mockReturnValue(ok(DEFAULT));
      const store = draftStore('home', 'away');
      (useNewGame as jest.Mock).mockReturnValue(store);
      const { getByLabelText } = await show(<LineupEditor side="home" nextHref="/new-game/confirm" />);

      expect(useDefaultLineup).toHaveBeenCalledWith('home');
      expect(store.setLineup).not.toHaveBeenCalled();
      await fireEvent.press(getByLabelText('Use default lineup'));

      const [side, slots] = store.setLineup.mock.calls[0] as [string, { player_id: string | null; fielding_position: string | null }[]];
      expect(side).toBe('home');
      expect(slots).toHaveLength(9);
      expect(slots[0]).toEqual({ player_id: 'p1', fielding_position: 'SS' });
      expect(slots[1]).toEqual({ player_id: null, fielding_position: 'P' });
    });

    it('is not rendered when the team has no default', async () => {
      as('scorer');
      const { queryByLabelText } = await show(<LineupEditor side="home" nextHref="/new-game/confirm" />);
      expect(queryByLabelText('Use default lineup')).toBeNull();
    });
  });

  it('still sends a user without picked teams back to step one', async () => {
    as('viewer');
    (useNewGame as jest.Mock).mockReturnValue(draftStore(null, null));
    const { getByText } = await show(<LineupEditor side="home" nextHref="/new-game/confirm" />);

    expect(getByText('Pick your teams first')).toBeTruthy();
  });
});
