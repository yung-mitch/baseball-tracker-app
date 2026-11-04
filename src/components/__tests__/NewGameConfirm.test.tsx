import { fireEvent, render } from '@testing-library/react-native';

import ConfirmScreen from '@/app/new-game/confirm';
import { GameSetupError, useStartGame } from '@/lib/game-api';
import { FriendlyError } from '@/lib/friendly-error';
import { START_GAME_FALLBACK, type DraftSlot } from '@/lib/lineup';
import { useLeague } from '@/lib/league-context';
import { useNewGame } from '@/lib/new-game-store';
import { usePlayers, useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { leagueContext } from '@/test/personas';

jest.mock('expo-router', () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/game-api', () => ({ ...jest.requireActual('@/lib/game-api'), useStartGame: jest.fn() }));
jest.mock('@/lib/new-game-store', () => ({ ...jest.requireActual('@/lib/new-game-store'), useNewGame: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  usePlayers: jest.fn(),
  useTeams: jest.fn(),
}));

const NINE = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
const draft = (prefix: string): DraftSlot[] =>
  NINE.map((fielding_position, i) => ({ player_id: `${prefix}-${i + 1}`, fielding_position }));
const roster = (team: string, prefix: string, seasonId = 'cur') =>
  NINE.map((_, i) => ({
    entryId: `e-${prefix}-${i + 1}`,
    playerId: `${prefix}-${i + 1}`,
    firstName: prefix.toUpperCase(),
    lastName: String(i + 1),
    jerseyNumber: null,
    primaryPosition: null,
    bats: null,
    throws: null,
    teamId: team,
    seasonId,
    active: true,
    activeElsewhere: false,
  }));

const mutateAsync = jest.fn(async (..._args: unknown[]) => 'g1');
const setGameId = jest.fn();

type StoreOverrides = Record<string, unknown>;

function setup(awayRoster = roster('away', 'a'), store: StoreOverrides = {}, teams: unknown[] = []) {
  (useLeague as jest.Mock).mockReturnValue(leagueContext('scorer'));
  (useNewGame as jest.Mock).mockReturnValue({
    homeTeamId: 'home',
    awayTeamId: 'away',
    homeName: '',
    awayName: '',
    homeSlots: 9,
    awaySlots: 9,
    homeLineup: draft('h'),
    awayLineup: draft('a'),
    reset: jest.fn(),
    gameId: null,
    setGameId,
    ...store,
  });
  (useStartGame as jest.Mock).mockReturnValue({ mutateAsync, isPending: false });
  (useTeams as jest.Mock).mockReturnValue({ data: teams });
  (useCurrentSeason as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: { id: 'cur' } });
  (usePlayers as jest.Mock).mockImplementation((teamId: string) => ({
    isPending: false,
    isError: false,
    data: teamId === 'home' ? roster('home', 'h') : awayRoster,
  }));
}

beforeEach(() => jest.clearAllMocks());

it('starts the ad-hoc game with the season the lineups were checked against', async () => {
  setup();
  const ui = await render(<ConfirmScreen />);
  expect(usePlayers).toHaveBeenCalledWith('away', 'cur');
  await fireEvent.press(ui.getByLabelText('Start game'));
  expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ seasonId: 'cur' }));
});

it('sends both sides as rostered with their lineups', async () => {
  setup();
  const ui = await render(<ConfirmScreen />);
  await fireEvent.press(ui.getByLabelText('Start game'));
  const sent = (mutateAsync.mock.calls as unknown as [Record<string, { teamId: string; nameOnly: boolean; slots: number; lineup: unknown[] }>][])[0][0];
  expect(sent.home).toMatchObject({ teamId: 'home', nameOnly: false, slots: 9 });
  expect(sent.away).toMatchObject({ teamId: 'away', nameOnly: false });
  expect(sent.home.lineup).toHaveLength(9);
});

it('starts a game against a typed name with the Batters value, needing no roster', async () => {
  setup(undefined, { awayTeamId: null, awayName: ' Hawks ', awaySlots: 12, awayLineup: [] });
  const ui = await render(<ConfirmScreen />);
  expect(ui.getByText('Away: Hawks')).toBeTruthy();
  expect(ui.getByText('12 batters')).toBeTruthy();
  expect(ui.getByLabelText('Start game').props.accessibilityState.disabled).toBeFalsy();

  await fireEvent.press(ui.getByLabelText('Start game'));
  const sent = (mutateAsync.mock.calls as unknown as [Record<string, Record<string, unknown>>][])[0][0];
  expect(sent.away).toMatchObject({ name: 'Hawks', nameOnly: true, slots: 12 });
  expect(sent.away.teamId ?? null).toBeNull();
  expect(sent.home).toMatchObject({ teamId: 'home', nameOnly: false });
});

it('treats an existing name-only team as name-only on both sides', async () => {
  setup(undefined, {}, [
    { id: 'home', name: 'Reds', kind: 'name_only' },
    { id: 'away', name: 'Blues', kind: 'name_only' },
  ]);
  const ui = await render(<ConfirmScreen />);
  expect(ui.getByText('Home: Reds')).toBeTruthy();
  await fireEvent.press(ui.getByLabelText('Start game'));
  const sent = (mutateAsync.mock.calls as unknown as [Record<string, Record<string, unknown>>][])[0][0];
  expect(sent.home).toMatchObject({ teamId: 'home', nameOnly: true });
  expect(sent.away).toMatchObject({ teamId: 'away', nameOnly: true });
});

it('blocks a lineup holding a player who is no longer on the roster', async () => {
  setup(roster('away', 'a').slice(1));
  const ui = await render(<ConfirmScreen />);
  expect(
    ui.getByText("Away: A player in this lineup is no longer on the team's roster. Go back and pick again.")
  ).toBeTruthy();
  expect(ui.getByLabelText('Start game').props.accessibilityState.disabled).toBe(true);
});

it('shows a start failure as plain text, not the raw error', async () => {
  setup();
  mutateAsync.mockRejectedValueOnce(new Error('TypeError: Network request failed'));
  const ui = await render(<ConfirmScreen />);
  await fireEvent.press(ui.getByLabelText('Start game'));

  expect(await ui.findByText(START_GAME_FALLBACK)).toBeTruthy();
  expect(ui.queryByText(/Network request/)).toBeNull();
});

it('shows a friendly start failure as it is', async () => {
  setup();
  mutateAsync.mockRejectedValueOnce(
    new FriendlyError("Could not save the lineups, so the game was not created. You can't edit this lineup.")
  );
  const ui = await render(<ConfirmScreen />);
  await fireEvent.press(ui.getByLabelText('Start game'));

  expect(
    await ui.findByText("Could not save the lineups, so the game was not created. You can't edit this lineup.")
  ).toBeTruthy();
});

it('keeps the created game when a later step fails, then retries it without creating another', async () => {
  setup();
  mutateAsync.mockRejectedValueOnce(new GameSetupError('g9', 'Both lineups need a pitcher (P) before the game can start.'));
  const ui = await render(<ConfirmScreen />);
  await fireEvent.press(ui.getByLabelText('Start game'));

  expect(await ui.findByText(/^The game was set up but couldn't be started./)).toBeTruthy();
  expect(setGameId).toHaveBeenCalledWith('g9');
  expect(mutateAsync.mock.calls[0][0]).not.toHaveProperty('resumeGameId', 'g9');

  // The store now holds the id: the button says Retry and resumes that game.
  setup(undefined, { gameId: 'g9' });
  const retry = await render(<ConfirmScreen />);
  await fireEvent.press(retry.getByLabelText('Retry'));
  expect(mutateAsync).toHaveBeenLastCalledWith(expect.objectContaining({ resumeGameId: 'g9' }));
});
