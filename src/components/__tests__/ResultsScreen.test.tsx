import { fireEvent, render } from '@testing-library/react-native';

import ResultsScreen from '@/app/game/[id]/results';
import { useBoxScore, useGameState, useGameTeams } from '@/lib/game-api';
import { useGames } from '@/lib/games-api';
import { useLeagueDetails } from '@/lib/league-api';
import { useStandings } from '@/lib/stats-api';

const mockReplace = jest.fn();
const mockScreenOptions = jest.fn();
let mockParams: Record<string, string> = { id: 'g1' };

jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: unknown }) => {
      mockScreenOptions(options);
      return null;
    },
  },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ replace: mockReplace, push: jest.fn() }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/game-api', () => ({
  useGameState: jest.fn(),
  useGameTeams: jest.fn(),
  useBoxScore: jest.fn(),
}));
jest.mock('@/lib/games-api', () => ({
  ...jest.requireActual('@/lib/games-api'),
  useGames: jest.fn(),
}));
jest.mock('@/lib/stats-api', () => ({ useStandings: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn() }));

const ok = (data: unknown) => ({ isPending: false, isError: false, data, refetch: jest.fn() });

const STATE = {
  status: 'final',
  inning: 7,
  half: 'bottom',
  score: { home: 5, away: 3 },
  linescore: [],
  end_reason: null,
};
const TEAMS = {
  leagueId: 'L',
  seasonId: 's1',
  homeTeamId: 'home',
  awayTeamId: 'away',
  homeName: 'Bears',
  awayName: 'Tigers',
  homeTeam: { name: 'Bears', abbreviation: 'BEA', primaryColor: null, secondaryColor: null },
  awayTeam: { name: 'Tigers', abbreviation: 'TIG', primaryColor: null, secondaryColor: null },
  scheduledAt: '2026-06-01T18:00:00Z',
};
const team = (teamId: string, name: string) => ({
  teamId,
  name,
  batting: [],
  battingTotals: null,
  pitching: [],
});
const BOX = {
  away: team('away', 'Tigers'),
  home: team('home', 'Bears'),
  unassigned: { batting: [], pitching: [] },
};
const next = (id: string, over: Record<string, unknown>) => ({
  id,
  status: 'scheduled',
  scheduledAt: '2026-06-08T22:00:00Z',
  createdAt: '2026-05-01T00:00:00Z',
  homeTeamId: 'home',
  awayTeamId: 'other',
  homeName: 'Bears',
  awayName: 'Wolves',
  venue: 'Memorial Field',
  ...over,
});

async function setup(games: unknown[] = []) {
  (useGameState as jest.Mock).mockReturnValue(ok({ ...STATE }));
  (useGameTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  (useBoxScore as jest.Mock).mockReturnValue(ok(BOX));
  (useStandings as jest.Mock).mockReturnValue(
    ok([
      { teamId: 'home', w: 4, l: 2, t: 0 },
      { teamId: 'away', w: 3, l: 3, t: 1 },
    ])
  );
  (useGames as jest.Mock).mockReturnValue(ok(games));
  (useLeagueDetails as jest.Mock).mockReturnValue(ok({ timezone: 'America/Chicago' }));
  return await render(<ResultsScreen />);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'g1' };
});

describe('ResultsScreen', () => {
  it('shows the final score and both records', async () => {
    const ui = await setup();
    expect(ui.getByText('Final')).toBeTruthy();
    expect(ui.getByLabelText('Tigers record').props.children).toBe('3-3-1');
    expect(ui.getByLabelText('Bears record').props.children).toBe('4-2');
    expect(ui.getByLabelText('Tigers 3')).toBeTruthy();
    expect(ui.getByLabelText('Bears 5')).toBeTruthy();
  });

  it("shows each team's next game, or that there is none", async () => {
    const ui = await setup([next('n1', {})]);
    expect(ui.getByText(/Next: .*5:00 PM · vs Wolves · Memorial Field/)).toBeTruthy();
    expect(ui.getAllByText('No game scheduled')).toHaveLength(1);
  });

  it('says no game is scheduled for either team when there are none', async () => {
    const ui = await setup();
    expect(ui.getAllByText('No game scheduled')).toHaveLength(2);
  });

  it('shows the box score tables', async () => {
    const ui = await setup();
    expect(ui.getByText('Tigers (away)')).toBeTruthy();
    expect(ui.getByText('Bears (home)')).toBeTruthy();
  });

  it('notes a game that ended early', async () => {
    const ui = await setup();
    (useGameState as jest.Mock).mockReturnValue(ok({ ...STATE, end_reason: 'mercy' }));
    await ui.rerender(<ResultsScreen />);
    expect(ui.getByText('Ended early: mercy rule')).toBeTruthy();
  });

  it("keeps the normal Back when opened from a finished game's overview", async () => {
    await setup();
    expect(mockScreenOptions).not.toHaveBeenCalled();
  });

  it('hides Back and the swipe when the game has just ended', async () => {
    mockParams = { id: 'g1', ended: '1' };
    await setup();
    expect(mockScreenOptions).toHaveBeenCalledWith(
      expect.objectContaining({ headerBackVisible: false, gestureEnabled: false })
    );
    const options = mockScreenOptions.mock.calls[0][0] as { headerLeft: () => unknown };
    expect(options.headerLeft()).toBeNull();
  });

  it('Home replaces the stack', async () => {
    const ui = await setup();
    await fireEvent.press(ui.getByText('Home'));
    expect(mockReplace).toHaveBeenCalledWith('/home');
  });
});

describe('ResultsScreen load failures', () => {
  it("does not claim there is no next game when the games failed to load", async () => {
    const ui = await setup();
    (useGames as jest.Mock).mockReturnValue({ isPending: false, isError: true, data: undefined, refetch: jest.fn() });
    await ui.rerender(<ResultsScreen />);
    expect(ui.queryByText('No game scheduled')).toBeNull();
    expect(ui.getAllByText("Couldn't load the next game")).toHaveLength(2);
  });

  it('shows a dash, not a spinner, for a record that failed to load', async () => {
    const ui = await setup();
    (useStandings as jest.Mock).mockReturnValue({ isPending: false, isError: true, data: undefined, refetch: jest.fn() });
    await ui.rerender(<ResultsScreen />);
    expect(ui.getByLabelText('Bears record').props.children).toBe('–');
    expect(ui.getByLabelText('Tigers record').props.children).toBe('–');
  });
});
