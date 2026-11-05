import { act, fireEvent, render } from '@testing-library/react-native';

import GameOverviewScreen from '@/app/game/[id]';
import { confirmAction } from '@/lib/confirm';
import {
  useEndGame,
  useGamePitcherRest,
  useGameState,
  useGameTeams,
  useLineupSlots,
  usePlayerMap,
  useStartScheduledGame,
} from '@/lib/game-api';
import type { GameState } from '@/lib/game-state';
import type { LineupSlot } from '@/lib/lineup';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { usePlayers } from '@/lib/roster-api';
import { useSetGameStatus } from '@/lib/schedule-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();
const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'g1' }),
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn(), confirmAction: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn() }));
jest.mock('@/lib/schedule-api', () => ({ useSetGameStatus: jest.fn() }));
jest.mock('@/hooks/use-live-game', () => ({ useLiveGame: jest.fn() }));
jest.mock('@/lib/game-api', () => ({
  useGameState: jest.fn(),
  useGameTeams: jest.fn(),
  usePlayerMap: jest.fn(),
  useEndGame: jest.fn(),
  useRestOverrides: jest.fn(() => ({ isPending: false, isError: false, data: [] })),
  useGamePitcherRest: jest.fn(),
  useLineupSlots: jest.fn(),
  useStartScheduledGame: jest.fn(),
  usePlayByPlay: () => ({ isPending: false, isError: false, data: [], isRefetching: false, refetch: jest.fn() }),
}));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  usePlayers: jest.fn(),
}));

const NOT_STARTED: GameState = {
  status: 'scheduled',
  inning: null,
  half: null,
  outs: 0,
  balls: 0,
  strikes: 0,
  fouls: 0,
  score: { home: 0, away: 0 },
  linescore: [],
  runners: { first: null, second: null, third: null },
  batting_team_id: null,
  fielding_team_id: null,
  batter: null,
  on_deck: null,
  in_hole: null,
  pa_open: false,
  pitch_number_in_pa: 0,
  version: 3,
  pitcher: null,
  pitch_limit: null,
  rest_rules: [],
  pitcher_change_required: false,
  end_reason: null,
};

const NINE = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
const ready = (prefix: string): LineupSlot[] =>
  NINE.map((fielding_position, i) => ({
    batting_order: i + 1,
    player_id: `${prefix}-${i + 1}`,
    fielding_position,
  }));

/** A team's active roster in the game's season (s1): players `${prefix}-1` to `${prefix}-n`. */
const roster = (prefix: string, n = 9) =>
  Array.from({ length: n }, (_, i) => ({
    entryId: `e-${prefix}-${i + 1}`,
    playerId: `${prefix}-${i + 1}`,
    firstName: 'Pat',
    lastName: `${prefix}${i + 1}`,
    jerseyNumber: null,
    primaryPosition: null,
    bats: null,
    throws: null,
    seasonId: 's1',
    active: true,
  }));

const start = jest.fn();

function setup(
  persona: PersonaName,
  {
    status = 'scheduled',
    slots = {},
    startResult = {},
    rosters = { home: roster('h'), away: roster('a') },
    resting = {},
    seasonArchived = false,
  }: {
    status?: GameState['status'];
    slots?: Record<string, LineupSlot[]>;
    startResult?: Record<string, unknown>;
    rosters?: Record<string, ReturnType<typeof roster>>;
    /** Player id to the date he can pitch again (game_pitcher_rest). */
    resting?: Record<string, string>;
    seasonArchived?: boolean;
  } = {}
) {
  (useGamePitcherRest as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: new Map(Object.entries(resting)),
  });
  (usePlayers as jest.Mock).mockImplementation((teamId: string) => ({
    isPending: false,
    isError: false,
    data: rosters[teamId] ?? [],
  }));
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
  (useGameState as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: { ...NOT_STARTED, status },
  });
  (useGameTeams as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      leagueId: 'L',
      homeTeamId: 'home',
      awayTeamId: 'away',
      homeName: 'Bears',
      awayName: 'Tigers',
      homeTeam: { name: 'Bears', abbreviation: 'BEA', primaryColor: null, secondaryColor: null },
      awayTeam: { name: 'Tigers', abbreviation: null, primaryColor: null, secondaryColor: null },
      seasonId: 's1',
      seasonArchived,
      status,
      scheduledAt: '2026-03-09T00:00:00+00:00',
      venue: 'Memorial Field',
      forfeitWinnerTeamId: null,
    },
  });
  (usePlayerMap as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: new Map() });
  (useEndGame as jest.Mock).mockReturnValue({ mutate: jest.fn(), isPending: false, isError: false });
  (useSetGameStatus as jest.Mock).mockReturnValue({ mutate: jest.fn(), isPending: false, isError: false });
  (useLeagueDetails as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: { id: 'L', name: 'Sunday League', timezone: 'America/Chicago' },
  });
  (useLineupSlots as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: slots });
  (useStartScheduledGame as jest.Mock).mockReturnValue({
    mutate: start,
    isPending: false,
    isError: false,
    error: null,
    ...startResult,
  });
}

const EDIT_AWAY = 'Edit Tigers lineup';
const EDIT_HOME = 'Edit Bears lineup';
const disabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) =>
  el.props.accessibilityState?.disabled;

beforeEach(() => jest.clearAllMocks());

describe('a scheduled game', () => {
  it.each(['scorer', 'owner', 'originalOwner'] as const)(
    'in an archived season shows neither Edit lineup nor Start game to a %s',
    async (persona) => {
      setup(persona, { seasonArchived: true, slots: { home: ready('h'), away: ready('a') } });
      const ui = await render(<GameOverviewScreen />);
      expect(ui.getByText('This season is archived.')).toBeTruthy();
      expect(ui.queryByLabelText(EDIT_AWAY)).toBeNull();
      expect(ui.queryByLabelText(EDIT_HOME)).toBeNull();
      expect(ui.queryByLabelText('Start game')).toBeNull();
    }
  );

  it("shows each team's lineup status", async () => {
    setup('viewer', { slots: { home: ready('h'), away: ready('a').slice(0, 4) } });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Tigers (away): Lineup incomplete')).toBeTruthy();
    expect(ui.getByText('Bears (home): Lineup set')).toBeTruthy();

    setup('viewer');
    const empty = await render(<GameOverviewScreen />);
    expect(empty.getByText('Tigers (away): No lineup yet')).toBeTruthy();
    expect(empty.getByText('Bears (home): No lineup yet')).toBeTruthy();
  });

  it.each(['scorer', 'owner', 'originalOwner'] as const)(
    'gives a %s (who can score) Start game, disabled until both lineups are ready, and the edits save_lineup allows',
    async (persona) => {
      setup(persona, { slots: { home: ready('h') } });
      const ui = await render(<GameOverviewScreen />);
      // Owners and scorers edit both lineups.
      expect(ui.getByLabelText(EDIT_AWAY)).toBeTruthy();
      expect(ui.getByLabelText(EDIT_HOME)).toBeTruthy();
      expect(disabled(ui.getByLabelText('Start game'))).toBe(true);
      expect(ui.getByText('Both lineups need to be set before the game can start.')).toBeTruthy();
      await fireEvent.press(ui.getByLabelText('Start game'));
      expect(start).not.toHaveBeenCalled();
    }
  );

  it('starts the game once both lineups are ready, after a confirmation', async () => {
    setup('scorer', { slots: { home: ready('h'), away: ready('a') } });
    const ui = await render(<GameOverviewScreen />);
    // Both rosters are read in the game's own season.
    expect(usePlayers).toHaveBeenCalledWith('home', 's1');
    expect(usePlayers).toHaveBeenCalledWith('away', 's1');
    const button = ui.getByLabelText('Start game');
    expect(disabled(button)).toBe(false);
    await fireEvent.press(button);
    expect(start).not.toHaveBeenCalled();
    const [options, onConfirm] = (confirmAction as jest.Mock).mock.calls[0];
    expect(options).toEqual({
      title: 'Start Tigers at Bears?',
      message: "This can't be undone.",
      confirmLabel: 'Start game',
    });
    await act(async () => onConfirm());
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the confirmation is dismissed', async () => {
    setup('owner', { slots: { home: ready('h'), away: ready('a') } });
    const ui = await render(<GameOverviewScreen />);
    await fireEvent.press(ui.getByLabelText('Start game'));
    expect(confirmAction).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it('reads a lineup saved before a transfer as needing changes, and keeps Start disabled', async () => {
    // h-4 was saved in the home lineup, then transferred to the away team, whose lineup uses him too.
    const away = ready('a').map((s) => (s.batting_order === 4 ? { ...s, player_id: 'h-4' } : s));
    setup('scorer', {
      slots: { home: ready('h'), away },
      rosters: {
        home: roster('h').filter((p) => p.playerId !== 'h-4'),
        away: [...roster('a'), { ...roster('h')[3], entryId: 'e-moved' }],
      },
    });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Bears (home): Lineup needs changes')).toBeTruthy();
    expect(ui.getByText('Tigers (away): Lineup needs changes')).toBeTruthy();
    expect(
      ui.getAllByText("1 saved player can't play in this game: they left the roster or are in the other lineup.")
    ).toHaveLength(2);
    expect(ui.getByText('Fix the lineups that need changes before the game can start.')).toBeTruthy();
    expect(disabled(ui.getByLabelText('Start game'))).toBe(true);
    await fireEvent.press(ui.getByLabelText('Start game'));
    expect(confirmAction).not.toHaveBeenCalled();
  });

  it('counts every saved player who left the roster', async () => {
    setup('viewer', {
      slots: { home: ready('h'), away: ready('a') },
      rosters: { home: roster('h', 7), away: roster('a') },
    });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Bears (home): Lineup needs changes')).toBeTruthy();
    expect(
      ui.getByText("2 saved players can't play in this game: they left the roster or are in the other lineup.")
    ).toBeTruthy();
    expect(ui.getByText('Tigers (away): Lineup set')).toBeTruthy();
  });

  it('shows a start refused for a stale lineup as plain text', async () => {
    setup('scorer', {
      slots: { home: ready('h'), away: ready('a') },
      startResult: {
        isError: true,
        error: { code: '55000', message: 'player p is in both lineups; fix the lineup first' },
      },
    });
    const ui = await render(<GameOverviewScreen />);
    expect(
      ui.getByText(
        'A lineup has a player who left the roster or is in both lineups. Fix the lineups, then start the game.'
      )
    ).toBeTruthy();
    expect(ui.queryByText(/fix the lineup first/)).toBeNull();
  });

  it('shows a refused start as plain text', async () => {
    setup('scorer', {
      slots: { home: ready('h'), away: ready('a') },
      startResult: { isError: true, error: { code: '22023', message: 'team x has no pitcher in the lineup' } },
    });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Both lineups need a pitcher (P) before the game can start.')).toBeTruthy();
    expect(ui.queryByText(/no pitcher in the lineup/)).toBeNull();
  });

  it.each(['viewer'] as const)('shows a %s statuses only, or their own edit', async (persona) => {
    setup(persona, { slots: { home: ready('h'), away: ready('a') } });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Bears (home): Lineup set')).toBeTruthy();
    expect(ui.queryByLabelText(EDIT_HOME)).toBeNull();
    expect(ui.queryByLabelText('Start game')).toBeNull();
    if (persona === 'viewer') expect(ui.queryByLabelText(EDIT_AWAY)).toBeNull();
    else expect(ui.getByLabelText(EDIT_AWAY)).toBeTruthy();
  });

  it("shows a postponed game's lineups, with View lineup (to clear one) but no Start game", async () => {
    setup('owner', { status: 'postponed', slots: { home: ready('h') } });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Bears (home): Lineup set')).toBeTruthy();
    expect(ui.getByText('Tigers (away): No lineup yet')).toBeTruthy();
    expect(ui.queryByLabelText(EDIT_AWAY)).toBeNull();
    expect(ui.queryByLabelText(EDIT_HOME)).toBeNull();
    // Only a saved lineup has something to clear.
    expect(ui.queryByLabelText('View Tigers lineup')).toBeNull();
    expect(ui.queryByLabelText('Start game')).toBeNull();
    await fireEvent.press(ui.getByLabelText('View Bears lineup'));
    expect(mockPush).toHaveBeenCalledWith('/game/g1/lineup?teamId=home');
  });

  it('offers a viewer of a postponed game no View lineup', async () => {
    setup('viewer', { status: 'postponed', slots: { home: ready('h'), away: ready('a') } });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText('Bears (home): Lineup set')).toBeTruthy();
    expect(ui.queryByLabelText('View Bears lineup')).toBeNull();
    expect(ui.queryByLabelText('View Tigers lineup')).toBeNull();
  });

  it('explains a failed lineup load with a retry, never the raw error', async () => {
    setup('owner');
    const refetch = jest.fn();
    (useLineupSlots as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Could not load the lineups. relation boom'),
      refetch,
    });
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText("Couldn't load the lineups.")).toBeTruthy();
    expect(ui.queryByText(/relation boom/)).toBeNull();
    expect(ui.queryByLabelText('Start game')).toBeNull();
    await act(async () => fireEvent.press(ui.getByLabelText('Try again')));
    expect(refetch).toHaveBeenCalled();
  });

  it('never spins forever on a roster query that is not running (a disabled query stays pending)', async () => {
    setup('owner', { slots: { home: ready('h'), away: ready('a') } });
    (usePlayers as jest.Mock).mockImplementation((teamId: string) =>
      teamId === 'home'
        ? { isPending: true, isLoading: false, fetchStatus: 'idle', isError: false, data: undefined, refetch: jest.fn() }
        : { isPending: false, isLoading: false, isError: false, data: roster('a') }
    );
    const ui = await render(<GameOverviewScreen />);
    expect(ui.queryByLabelText('Loading')).toBeNull();
    expect(ui.getByText("Couldn't load the lineups.")).toBeTruthy();
  });

  it('shows the spinner while a roster is being fetched', async () => {
    setup('owner', { slots: { home: ready('h'), away: ready('a') } });
    (usePlayers as jest.Mock).mockImplementation((teamId: string) =>
      teamId === 'home'
        ? { isPending: true, isLoading: true, fetchStatus: 'fetching', isError: false, data: undefined }
        : { isPending: false, isLoading: false, isError: false, data: roster('a') }
    );
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByLabelText('Loading')).toBeTruthy();
  });

  it('explains a failed roster load the same way, and offers no Start game', async () => {
    setup('owner', { slots: { home: ready('h'), away: ready('a') } });
    const refetch = jest.fn();
    (usePlayers as jest.Mock).mockImplementation((teamId: string) =>
      teamId === 'home'
        ? {
            isPending: false,
            isError: true,
            error: { code: '', message: 'TypeError: Network request failed' },
            refetch,
          }
        : { isPending: false, isError: false, data: roster('a') }
    );
    const ui = await render(<GameOverviewScreen />);
    expect(ui.getByText("Couldn't load the lineups.")).toBeTruthy();
    expect(ui.queryByText(/Network request failed/)).toBeNull();
    expect(ui.queryByLabelText('Start game')).toBeNull();
    await act(async () => fireEvent.press(ui.getByLabelText('Try again')));
    expect(refetch).toHaveBeenCalled();
  });
});

describe('a scheduled game whose starting pitcher must rest', () => {
  const BOTH = { home: ready('h'), away: ready('a') };
  // The P slot of ready() is the first player: a-1 pitches for the Tigers.
  const RESTING = { 'a-1': '2026-10-30' };
  const BLOCKED =
    "Pat a1 can't pitch until Fri, Oct 30, 2026. Change the pitcher, or ask an owner to override.";

  it.each(['scorer'] as const)(
    'a resting starter blocks the scorer\'s Start: a %s sees it disabled, with why',
    async (persona) => {
      setup(persona, { slots: BOTH, resting: RESTING });
      const ui = await render(<GameOverviewScreen />);

      expect(ui.getByText(BLOCKED)).toBeTruthy();
      expect(disabled(ui.getByLabelText('Start game'))).toBe(true);
      expect(ui.queryByLabelText('Rest override reason')).toBeNull();

      await fireEvent.press(ui.getByLabelText('Start game'));
      expect(confirmAction).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    }
  );

  it('names a home starter the same way', async () => {
    setup('scorer', { slots: BOTH, resting: { 'h-1': '2026-11-02' } });
    const ui = await render(<GameOverviewScreen />);

    expect(
      ui.getByText(
        "Pat h1 can't pitch until Mon, Nov 2, 2026. Change the pitcher, or ask an owner to override."
      )
    ).toBeTruthy();
    expect(disabled(ui.getByLabelText('Start game'))).toBe(true);
  });

  it('ignores a resting player who is not a starting pitcher', async () => {
    setup('scorer', { slots: BOTH, resting: { 'a-2': '2026-10-30' } });
    const ui = await render(<GameOverviewScreen />);

    expect(disabled(ui.getByLabelText('Start game'))).toBe(false);
    expect(ui.queryByText(/can't pitch until/)).toBeNull();
  });

  it.each(['owner', 'originalOwner'] as const)(
    'lets a %s start with a reason, which is sent and kept',
    async (persona) => {
      setup(persona, { slots: BOTH, resting: RESTING });
      const ui = await render(<GameOverviewScreen />);

      expect(
        ui.getByText('Pat a1 must rest until Fri, Oct 30, 2026. As an owner you can start the game anyway.')
      ).toBeTruthy();
      // No reason, no start.
      expect(disabled(ui.getByLabelText('Start game'))).toBe(true);
      await fireEvent.changeText(ui.getByLabelText('Rest override reason'), '   ');
      expect(disabled(ui.getByLabelText('Start game'))).toBe(true);
      await fireEvent.changeText(ui.getByLabelText('Rest override reason'), 'x'.repeat(201));
      expect(disabled(ui.getByLabelText('Start game'))).toBe(true);
      expect(ui.getByText('Give a reason of 1 to 200 characters.')).toBeTruthy();

      await fireEvent.changeText(ui.getByLabelText('Rest override reason'), '  Short bench  ');
      expect(disabled(ui.getByLabelText('Start game'))).toBe(false);
      await fireEvent.press(ui.getByLabelText('Start game'));
      expect((confirmAction as jest.Mock).mock.calls[0][0]).toMatchObject({
        title: 'Start Tigers at Bears?',
        message: "This can't be undone. The rest override and its reason are recorded with the game.",
      });
      expect(start).not.toHaveBeenCalled();
      await act(async () => (confirmAction as jest.Mock).mock.calls[0][1]());
      expect(start).toHaveBeenCalledWith({ restOverrideReason: 'Short bench' });
    }
  );

  it('sends no reason when no starter is resting, even from staff', async () => {
    setup('owner', { slots: BOTH });
    const ui = await render(<GameOverviewScreen />);

    expect(ui.queryByLabelText('Rest override reason')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Start game'));
    await act(async () => (confirmAction as jest.Mock).mock.calls[0][1]());
    expect(start).toHaveBeenCalledWith();
  });

  it('waits for the rest list before Start can be pressed, and starts without it if it fails', async () => {
    setup('scorer', { slots: BOTH });
    (useGamePitcherRest as jest.Mock).mockReturnValue({ isPending: true, isError: false, data: undefined });
    const ui = await render(<GameOverviewScreen />);
    expect(disabled(ui.getByLabelText('Start game'))).toBe(true);

    (useGamePitcherRest as jest.Mock).mockReturnValue({ isPending: false, isError: true, data: undefined });
    await ui.rerender(<GameOverviewScreen />);
    expect(disabled(ui.getByLabelText('Start game'))).toBe(false);
  });

  it('shows a refusal for a resting starter in plain words', async () => {
    setup('scorer', {
      slots: BOTH,
      startResult: {
        isError: true,
        error: { code: '55000', message: 'pitcher x must rest: eligible on 2026-10-30' },
      },
    });
    const ui = await render(<GameOverviewScreen />);

    expect(
      ui.getByText('A starting pitcher must rest. Change the pitcher, or ask an owner to override.')
    ).toBeTruthy();
    expect(ui.queryByText(/eligible on/)).toBeNull();
  });

  it('shows a viewer no Start game and no rest warning', async () => {
    setup('viewer', { slots: BOTH, resting: RESTING });
    const ui = await render(<GameOverviewScreen />);

    expect(ui.queryByLabelText('Start game')).toBeNull();
    expect(ui.queryByText(/can't pitch until/)).toBeNull();
  });
});
