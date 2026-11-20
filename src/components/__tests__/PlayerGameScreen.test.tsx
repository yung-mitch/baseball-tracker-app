import { fireEvent, render } from '@testing-library/react-native';

import PlayerGameScreen, { PLAYER_GAME_ERROR } from '@/app/(tabs)/stats/player-game/[playerId]/[gameId]';
import { AT_BAT_LEGEND_LABEL } from '@/components/PitchChart';
import { useGameTeams, usePlayerMap } from '@/lib/game-api';
import { useLeagueDetails } from '@/lib/league-api';
import { usePlayerGame } from '@/lib/player-game-api';
import { usePitchLocations } from '@/lib/stats-api';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush }),
  useLocalSearchParams: () => ({ playerId: 'me', gameId: 'g1' }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/game-api', () => ({ useGameTeams: jest.fn(), usePlayerMap: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn() }));
jest.mock('@/lib/player-game-api', () => ({ usePlayerGame: jest.fn() }));
jest.mock('@/lib/stats-api', () => ({ usePitchLocations: jest.fn() }));

const ok = (data: unknown) => ({ isPending: false, isError: false, isRefetching: false, data, error: null, refetch: jest.fn() });
const look = { name: 'x', abbreviation: null, primaryColor: null };

const feedRow = (over: Record<string, unknown>) => ({
  game_id: 'g1', seq: 1, event_id: 'e1', event_type: 'pa_end', inning_number: 1, half: 'top',
  batter_id: null, pitcher_id: null, result: null, runs_scored: 0, fielding: null, ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  (usePlayerMap as jest.Mock).mockReturnValue(
    ok(new Map([['me', { name: 'Ann Lee' }], ['p', { name: 'Cy Young' }], ['b', { name: 'Bo Fox' }]]))
  );
  (useGameTeams as jest.Mock).mockReturnValue(
    ok({ homeName: 'Bears', awayName: 'Tigers', homeTeam: look, awayTeam: look, scheduledAt: '2026-04-05T18:00:00Z' })
  );
  (useLeagueDetails as jest.Mock).mockReturnValue(ok({ timezone: 'America/Chicago' }));
  (usePitchLocations as jest.Mock).mockReturnValue(ok([]));
  (usePlayerGame as jest.Mock).mockReturnValue(
    ok({
      feed: [
        feedRow({ seq: 2, event_id: 'e2', batter_id: 'me', pitcher_id: 'p', result: 'double' }),
        feedRow({ seq: 5, event_id: 'e5', half: 'bottom', batter_id: 'b', pitcher_id: 'me', result: 'strikeout_swinging' }),
      ],
      rbiByEvent: new Map([['e2', 1]]),
      runnerMoves: [],
      fieldingMoves: [{ eventId: 'e5', position: 'C', creditType: 'putout' }],
      atBatDetails: new Map([
        [
          'e2',
          {
            pitches: [
              { pitchNumber: 1, outcome: 'ball', zoneX: -0.2, zoneY: 0.5 },
              { pitchNumber: 2, outcome: 'in_play', zoneX: 0.5, zoneY: 0.5 },
            ],
            hit: { x: 0.7, y: 0.3, trajectory: 'line' },
            countWas: '1-0',
          },
        ],
      ]),
      line: {
        batting: { pa: 1, ab: 1, h: 1, hr: 0, rbi: 1, bb: 0, k: 0, sb: 0 },
        pitching: { outsRecorded: 3, bf: 3, h: 0, r: 0, er: 0, bb: 0, k: 1, pitches: 12, wp: 0, bk: 0 },
      },
    })
  );
});

it("shows the player's line and each play of their game, and opens the box score", async () => {
  const ui = await render(<PlayerGameScreen />);

  expect(ui.getByText('Ann Lee')).toBeTruthy();
  expect(ui.getByText('Tigers at Bears')).toBeTruthy();
  expect(ui.getByText('1 for 1 · R 0 · HR 0 · RBI 1 · BB 0 · K 0 · SB 0')).toBeTruthy();
  expect(ui.getByText('IP 1.0 · H 0 · R 0 · ER 0 · BB 0 · K 1')).toBeTruthy();
  expect(ui.getByText('PO 1 · A 0 · E 0')).toBeTruthy();
  expect(ui.getByLabelText('Top 1st, Ann Lee doubled, Count was 1-0, 1 RBI, vs Cy Young')).toBeTruthy();
  expect(ui.getByLabelText('Bottom 1st, Bo Fox struck out swinging, Putout at C')).toBeTruthy();
  expect(ui.getByText('Count was 1-0 · 1 RBI · vs Cy Young')).toBeTruthy();
  expect(ui.getByText('No base-running plays.')).toBeTruthy();
  expect(ui.getByText('Batters faced')).toBeTruthy();
  expect(usePitchLocations).toHaveBeenCalledWith('me', { gameId: 'g1' });

  await fireEvent.press(ui.getByLabelText('Box score'));
  expect(mockPush).toHaveBeenCalledWith('/game/g1/box-score');
});

it("opens an at-bat to its numbered pitches and where the ball went (D-154)", async () => {
  const ui = await render(<PlayerGameScreen />);
  const atBat = ui.getByLabelText('Top 1st, Ann Lee doubled, Count was 1-0, 1 RBI, vs Cy Young');
  expect(atBat.props.accessibilityState).toMatchObject({ expanded: false });
  expect(ui.queryByLabelText(/^Pitches: /)).toBeNull();

  await fireEvent.press(atBat);
  expect(ui.getByLabelText('Pitches: 1 ball, 2 in play')).toBeTruthy();
  expect(ui.getByLabelText(AT_BAT_LEGEND_LABEL)).toBeTruthy();
  expect(ui.getByText('Strike')).toBeTruthy();
  expect(ui.getByText('In play')).toBeTruthy();
  expect(ui.getByText('Line drive')).toBeTruthy();
  expect(ui.getByLabelText(/^Where the ball went: /)).toBeTruthy();

  await fireEvent.press(ui.getByLabelText('Top 1st, Ann Lee doubled, Count was 1-0, 1 RBI, vs Cy Young'));
  expect(ui.queryByLabelText(/^Pitches: /)).toBeNull();
});

it('says when the player did nothing in the game', async () => {
  (usePlayerGame as jest.Mock).mockReturnValue(
    ok({ feed: [], rbiByEvent: new Map(), runnerMoves: [], fieldingMoves: [], atBatDetails: new Map(), line: { batting: null, pitching: null } })
  );
  const ui = await render(<PlayerGameScreen />);
  expect(ui.getByText('Nothing recorded')).toBeTruthy();
  expect(usePitchLocations).not.toHaveBeenCalled();
});

it('shows the fallback, never raw server text, and retries', async () => {
  const refetch = jest.fn();
  (usePlayerGame as jest.Mock).mockReturnValue({
    isPending: false, isError: true, data: undefined, error: new Error('relation runner_advances'), refetch,
  });
  const ui = await render(<PlayerGameScreen />);
  expect(ui.getByText(PLAYER_GAME_ERROR)).toBeTruthy();
  expect(ui.queryByText(/runner_advances/)).toBeNull();
  await fireEvent.press(ui.getByText('Try again'));
  expect(refetch).toHaveBeenCalled();
});
