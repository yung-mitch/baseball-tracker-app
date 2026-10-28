import { fireEvent, render, waitFor } from '@testing-library/react-native';

import AddToRosterScreen from '@/app/(tabs)/rosters/add-to-roster';
import PlayerScreen from '@/app/(tabs)/rosters/player/[id]';
import PlayersScreen from '@/app/(tabs)/rosters/players';
import { useLeague } from '@/lib/league-context';
import { BIRTHDATE_MESSAGE, POACH_MESSAGE, type LeaguePlayer } from '@/lib/roster';
import {
  useAddToRoster,
  useLeaguePlayers,
  usePlayer,
  useTeams,
  useUpdatePlayer,
  type PlayerDetails,
} from '@/lib/roster-api';
import { NO_SEASON_MESSAGE, useCurrentSeason } from '@/lib/season';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ getState: () => ({ type: 'stack', index: 1 }), getParent: () => undefined }),
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  useTeams: jest.fn(),
  useLeaguePlayers: jest.fn(),
  usePlayer: jest.fn(),
  useUpdatePlayer: jest.fn(),
  useAddToRoster: jest.fn(),
}));

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
const ok = (data: unknown) => ({ isPending: false, isError: false, data, error: null, refetch: jest.fn(), isRefetching: false });

const TEAMS = [
  { id: 'home', name: 'Bears', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null },
  { id: 'away', name: 'Tigers', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null },
];

const player = (
  id: string,
  firstName: string,
  lastName: string,
  currentTeams: LeaguePlayer['currentTeams'] = []
): LeaguePlayer => ({ id, firstName, lastName, bats: null, throws: null, birthdate: null, currentTeams });

const PLAYERS = [
  player('p1', 'Ann', 'Ace', [{ teamId: 'away', teamName: 'Tigers', jerseyNumber: '7', active: true }]),
  player('p2', 'Bo', 'Bear', [{ teamId: 'home', teamName: 'Bears', jerseyNumber: '2', active: true }]),
  player('p3', 'Cy', 'Free'),
  player('p4', 'Di', 'Gone', [{ teamId: 'home', teamName: 'Bears', jerseyNumber: null, active: false }]),
];

const addToRoster = jest.fn();
const updatePlayer = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 'cur', name: '2026 Season', leagueId: 'L' }));
  (useLeaguePlayers as jest.Mock).mockReturnValue(ok(PLAYERS));
  addToRoster.mockResolvedValue(undefined);
  updatePlayer.mockResolvedValue(undefined);
  (useAddToRoster as jest.Mock).mockReturnValue({ mutateAsync: addToRoster, isPending: false });
  (useUpdatePlayer as jest.Mock).mockReturnValue({ mutateAsync: updatePlayer, isPending: false });
});

describe('Players directory', () => {
  it.each(['viewer', 'awayManager', 'leagueAdmin'] as const)('lists every player for a %s', async (persona) => {
    as(persona);
    const ui = await render(<PlayersScreen />);

    expect(ui.getByText('Ann Ace')).toBeTruthy();
    expect(ui.getByText('Tigers #7')).toBeTruthy();
    expect(ui.getByText('Cy Free')).toBeTruthy();
    expect(ui.getByText('Bears (inactive)')).toBeTruthy();
    expect(ui.getAllByText('Unrostered this season').length).toBeGreaterThan(0);
  });

  it('search filters by name', async () => {
    as('viewer');
    const ui = await render(<PlayersScreen />);

    await fireEvent.changeText(ui.getByLabelText('Search players'), 'ace');
    expect(ui.getByText('Ann Ace')).toBeTruthy();
    expect(ui.queryByText('Bo Bear')).toBeNull();
    expect(ui.queryByText('Cy Free')).toBeNull();

    await fireEvent.changeText(ui.getByLabelText('Search players'), 'nobody');
    expect(ui.getByText('No matching players')).toBeTruthy();
  });

  it('can show only players unrostered this season', async () => {
    as('viewer');
    const ui = await render(<PlayersScreen />);

    await fireEvent(ui.getByLabelText('Only players unrostered this season'), 'valueChange', true);
    expect(ui.queryByText('Ann Ace')).toBeNull();
    expect(ui.getByText('Cy Free')).toBeTruthy();
    expect(ui.getByText('Di Gone')).toBeTruthy();
  });

  it('opens a player', async () => {
    as('viewer');
    const ui = await render(<PlayersScreen />);

    await fireEvent.press(ui.getByLabelText('Ann Ace'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/rosters/player/[id]', params: { id: 'p1' } });
  });

  it('shows a load failure as plain text', async () => {
    as('viewer');
    (useLeaguePlayers as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      data: undefined,
      error: { code: '42P01', message: 'relation "players" does not exist' },
      refetch: jest.fn(),
    });
    const ui = await render(<PlayersScreen />);

    expect(ui.getByText('Could not load the players.')).toBeTruthy();
    expect(ui.queryByText(/relation/)).toBeNull();
  });
});

const DETAILS: PlayerDetails = {
  id: 'p1',
  firstName: 'Ann',
  lastName: 'Ace',
  bats: 'R',
  throws: 'L',
  birthdate: '2014-05-09',
  history: [
    {
      entryId: 'e1', teamId: 'away', teamName: 'Tigers', seasonId: 'cur', seasonName: '2026 Season',
      seasonStartsOn: '2026-04-01', isCurrent: true, archived: false, jerseyNumber: '7', primaryPosition: 'SS', active: true,
    },
    {
      entryId: 'e0', teamId: 'home', teamName: 'Bears', seasonId: 'old', seasonName: '2025 Season',
      seasonStartsOn: '2025-04-01', isCurrent: false, archived: true, jerseyNumber: '12', primaryPosition: null, active: true,
    },
  ],
};

const details = (patch: Partial<PlayerDetails> = {}) =>
  (usePlayer as jest.Mock).mockReturnValue(ok({ ...DETAILS, ...patch }));

describe('Player details', () => {
  beforeEach(() => {
    mockParams = { id: 'p1' };
    details();
  });

  it.each(['viewer', 'awayTeamAdmin'] as const)('shows a %s the details and history read-only', async (persona) => {
    as(persona);
    const ui = await render(<PlayerScreen />);

    expect(ui.getByText('Ann Ace')).toBeTruthy();
    expect(ui.getByText('Bats R · Throws L · Born 2014-05-09')).toBeTruthy();
    expect(ui.getByText('2026 Season · Current')).toBeTruthy();
    expect(ui.getByText('Tigers · #7 · SS')).toBeTruthy();
    expect(ui.getByText('2025 Season · Archived')).toBeTruthy();
    expect(ui.getByText('Bears · #12')).toBeTruthy();
    expect(ui.getByLabelText('View only')).toBeTruthy();
    expect(ui.queryByLabelText('Edit player')).toBeNull();
  });

  it('lets the manager of the team the player is active on edit them', async () => {
    as('awayManager');
    const ui = await render(<PlayerScreen />);

    await fireEvent.press(ui.getByLabelText('Edit player'));
    await fireEvent.changeText(ui.getByLabelText('First name'), ' Annie ');
    await fireEvent.changeText(ui.getByLabelText('Birthdate (optional)'), '');
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(updatePlayer).toHaveBeenCalledWith({
        playerId: 'p1',
        firstName: ' Annie ',
        lastName: 'Ace',
        birthdate: '',
        bats: 'R',
        throws: 'L',
      })
    );
  });

  it('does not let the manager edit a player who is inactive on their team', async () => {
    as('awayManager');
    details({ history: [{ ...DETAILS.history[0], active: false }] });
    const ui = await render(<PlayerScreen />);

    expect(ui.getByText('Tigers · #7 · SS · Inactive')).toBeTruthy();
    expect(ui.queryByLabelText('Edit player')).toBeNull();
  });

  it("does not let a manager edit another team's player", async () => {
    as('awayManager');
    details({ history: [{ ...DETAILS.history[0], teamId: 'home', teamName: 'Bears' }] });
    const ui = await render(<PlayerScreen />);

    expect(ui.queryByLabelText('Edit player')).toBeNull();
  });

  it.each(['leagueAdmin', 'commissioner'] as const)('lets a %s edit any player, checking the birthdate', async (persona) => {
    as(persona);
    details({ history: [] });
    const ui = await render(<PlayerScreen />);

    expect(ui.getByText('Not on any roster yet.')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Edit player'));
    await fireEvent.changeText(ui.getByLabelText('Birthdate (optional)'), '2014-02-30');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(ui.getByText(BIRTHDATE_MESSAGE)).toBeTruthy();
    expect(updatePlayer).not.toHaveBeenCalled();
  });

  it('shows a refused save as plain text', async () => {
    as('leagueAdmin');
    updatePlayer.mockRejectedValue({ code: '23514', message: 'violates check constraint "players_last_name_length"' });
    const ui = await render(<PlayerScreen />);

    await fireEvent.press(ui.getByLabelText('Edit player'));
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(await ui.findByText('Enter a last name of 1 to 40 characters.')).toBeTruthy();
    expect(ui.queryByText(/check constraint/)).toBeNull();
  });

  it('says so when the player is not in this league', async () => {
    as('viewer');
    (usePlayer as jest.Mock).mockReturnValue(ok(null));
    const ui = await render(<PlayerScreen />);

    expect(ui.getByText('Player not found')).toBeTruthy();
  });

  describe('Transfer', () => {
    it.each(['viewer', 'awayTeamAdmin', 'awayManager'] as const)('is not offered to a %s', async (persona) => {
      as(persona);
      const ui = await render(<PlayerScreen />);

      expect(ui.queryByLabelText(/^Transfer/)).toBeNull();
    });

    it.each(['leagueAdmin', 'commissioner'] as const)(
      'opens for a %s on a season where the player is active, and not on an archived one',
      async (persona) => {
        as(persona);
        const ui = await render(<PlayerScreen />);

        // DETAILS: active in the current season, active in an archived one.
        expect(ui.getAllByLabelText(/^Transfer/)).toHaveLength(1);
        await fireEvent.press(ui.getByLabelText('Transfer Ann Ace for 2026 Season'));
        expect(mockPush).toHaveBeenCalledWith({
          pathname: '/rosters/transfer',
          params: { playerId: 'p1', seasonId: 'cur' },
        });
      }
    );

    it('tells the buttons apart by season when more than one season qualifies', async () => {
      as('leagueAdmin');
      details({
        history: [
          DETAILS.history[0],
          {
            ...DETAILS.history[0],
            entryId: 'e2',
            seasonId: 'next',
            seasonName: '2027 Season',
            isCurrent: false,
            seasonStartsOn: '2027-04-01',
          },
        ],
      });
      const ui = await render(<PlayerScreen />);

      expect(ui.getByLabelText('Transfer Ann Ace for 2026 Season')).toBeTruthy();
      await fireEvent.press(ui.getByLabelText('Transfer Ann Ace for 2027 Season'));
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/rosters/transfer',
        params: { playerId: 'p1', seasonId: 'next' },
      });
    });

    it('is not offered for a season where the player has no active entry', async () => {
      as('leagueAdmin');
      details({ history: [{ ...DETAILS.history[0], active: false }, DETAILS.history[1]] });
      const ui = await render(<PlayerScreen />);

      expect(ui.queryByLabelText(/^Transfer/)).toBeNull();
    });

    it('is not offered to staff for a player who was never rostered', async () => {
      as('leagueAdmin');
      details({ history: [] });
      const ui = await render(<PlayerScreen />);

      expect(ui.queryByLabelText(/^Transfer/)).toBeNull();
    });
  });
});

describe('Add to roster', () => {
  beforeEach(() => {
    mockParams = { teamId: 'away' };
  });

  it.each(['viewer', 'awayTeamAdmin'] as const)('blocks a %s', async (persona) => {
    as(persona);
    const ui = await render(<AddToRosterScreen />);

    expect(ui.getByText("You can't add players")).toBeTruthy();
    expect(ui.queryByLabelText('Search players')).toBeNull();
  });

  it("blocks another team's manager", async () => {
    as('awayManager');
    mockParams = { teamId: 'home' };
    const ui = await render(<AddToRosterScreen />);

    expect(ui.getByText("You can't add players")).toBeTruthy();
  });

  it("offers the team's manager only players not active on another team, and adds one", async () => {
    as('awayManager');
    const ui = await render(<AddToRosterScreen />);

    expect(ui.queryByLabelText('Ann Ace')).toBeNull(); // already on the Tigers
    expect(ui.queryByLabelText('Bo Bear')).toBeNull(); // active on the Bears
    expect(ui.getByLabelText('Cy Free')).toBeTruthy();
    expect(ui.getByLabelText('Di Gone')).toBeTruthy(); // inactive elsewhere

    await fireEvent.press(ui.getByLabelText('Cy Free'));
    await fireEvent.changeText(ui.getByLabelText('Jersey number'), '00');
    await fireEvent.press(ui.getByLabelText('Position C'));
    await fireEvent.press(ui.getByLabelText('Add to roster'));

    await waitFor(() =>
      expect(addToRoster).toHaveBeenCalledWith({
        playerId: 'p3',
        teamId: 'away',
        seasonId: 'cur',
        jerseyNumber: '00',
        primaryPosition: 'C',
      })
    );
    expect(mockBack).toHaveBeenCalled();
  });

  it.each(['leagueAdmin', 'commissioner'] as const)('offers a %s players active on another team too', async (persona) => {
    as(persona);
    const ui = await render(<AddToRosterScreen />);

    expect(ui.getByLabelText('Bo Bear')).toBeTruthy();
    expect(ui.getByText('Active on Bears this season')).toBeTruthy();
    expect(ui.queryByLabelText('Ann Ace')).toBeNull();
  });

  it('shows a refusal as plain text and stays open', async () => {
    as('awayManager');
    addToRoster.mockRejectedValue({
      code: '42501',
      message: 'player p3 is already active on another team this season; only league staff may roster them on a second team',
    });
    const ui = await render(<AddToRosterScreen />);

    await fireEvent.press(ui.getByLabelText('Cy Free'));
    await fireEvent.press(ui.getByLabelText('Add to roster'));

    expect(await ui.findByText(POACH_MESSAGE)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("tells the team's manager when every player is on a team", async () => {
    as('awayManager');
    (useLeaguePlayers as jest.Mock).mockReturnValue(ok([PLAYERS[0], PLAYERS[1]]));
    const ui = await render(<AddToRosterScreen />);

    expect(ui.getByText('Every league player is already on a team this season. Use Add player to create a new one.')).toBeTruthy();
  });

  it('tells league staff when every player is on this roster already', async () => {
    as('leagueAdmin');
    (useLeaguePlayers as jest.Mock).mockReturnValue(ok([PLAYERS[0]]));
    const ui = await render(<AddToRosterScreen />);

    expect(
      ui.getByText('Every league player is already on the Tigers roster this season. Use Add player to create a new one.')
    ).toBeTruthy();
  });

  it.each(['awayManager', 'leagueAdmin'] as const)('tells a %s when the league has no players yet', async (persona) => {
    as(persona);
    (useLeaguePlayers as jest.Mock).mockReturnValue(ok([]));
    const ui = await render(<AddToRosterScreen />);

    expect(ui.getByText('The league has no players yet. Use Add player to create one.')).toBeTruthy();
  });

  it('needs a current season', async () => {
    as('awayManager');
    (useCurrentSeason as jest.Mock).mockReturnValue(ok(null));
    const ui = await render(<AddToRosterScreen />);

    expect(ui.getByText(NO_SEASON_MESSAGE)).toBeTruthy();
    expect(ui.queryByLabelText('Cy Free')).toBeNull();
  });
});
