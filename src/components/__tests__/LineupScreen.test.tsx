import { act, fireEvent, render } from '@testing-library/react-native';

import LineupScreen from '@/app/game/[id]/lineup';
import { confirmDestructive } from '@/lib/confirm';
import { useGameRoster, useGameTeams, useLineupSlots, useSaveLineup } from '@/lib/game-api';
import type { LineupSlot } from '@/lib/lineup';
import { useLeague } from '@/lib/league-context';
import { usePlayers } from '@/lib/roster-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string> = { id: 'g1', teamId: 'away' };

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn() }));
jest.mock('@/lib/game-api', () => ({
  useGameTeams: jest.fn(),
  useLineupSlots: jest.fn(),
  useSaveLineup: jest.fn(),
  useGameRoster: jest.fn(),
}));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  usePlayers: jest.fn(),
}));

const NINE = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
const SAVED: LineupSlot[] = NINE.map((fielding_position, i) => ({
  batting_order: i + 1,
  player_id: `a-${i + 1}`,
  fielding_position,
}));

function entry(n: number, overrides: Record<string, unknown> = {}) {
  return {
    entryId: `e-${n}`,
    playerId: `a-${n}`,
    firstName: 'Pat',
    lastName: `P${n}`,
    jerseyNumber: String(n),
    primaryPosition: null,
    bats: null,
    throws: null,
    teamId: 'away',
    seasonId: 's-game',
    active: true,
    activeElsewhere: false,
    ...overrides,
  };
}

const mutate = jest.fn();

function setup(
  persona: PersonaName,
  {
    status = 'scheduled',
    saved = { away: SAVED } as Record<string, LineupSlot[]>,
    save = {},
  }: { status?: string; saved?: Record<string, LineupSlot[]>; save?: Record<string, unknown> } = {}
) {
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
  (useGameTeams as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      leagueId: 'L',
      homeTeamId: 'home',
      awayTeamId: 'away',
      scorerTeamId: 'home',
      homeName: 'Bears',
      awayName: 'Tigers',
      seasonId: 's-game',
      status,
    },
  });
  (useLineupSlots as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: saved });
  (useSaveLineup as jest.Mock).mockReturnValue({
    mutate,
    isPending: false,
    isError: false,
    error: null,
    ...save,
  });
  (useGameRoster as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: { players: new Map([['a-1', { name: 'Pat P1', jersey: '1' }]]) },
  });
  // Ten active players of the game's season, one inactive and one of another season.
  (usePlayers as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: [
      ...Array.from({ length: 10 }, (_, i) => entry(i + 1)),
      entry(11, { active: false }),
      entry(12, { seasonId: 's-current' }),
    ],
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'g1', teamId: 'away' };
});

describe('LineupScreen', () => {
  it('reads the roster of the game season and saves the edited slots', async () => {
    setup('awayTeamAdmin');
    const ui = await render(<LineupScreen />);

    expect(usePlayers).toHaveBeenCalledWith('away', 's-game');
    // The saved lineup is the starting draft.
    expect(ui.getByText('1. Pat P1 · P')).toBeTruthy();
    // Slot 1 is open: the inactive and other-season players are not offered.
    expect(ui.queryByLabelText('Slot 1 player #11 Pat P11')).toBeNull();
    expect(ui.queryByLabelText('Slot 1 player #12 Pat P12')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Slot 1 player #10 Pat P10'));
    await fireEvent.press(ui.getByLabelText('Save lineup'));

    expect(mutate).toHaveBeenCalledTimes(1);
    const [vars, options] = mutate.mock.calls[0] as [
      { slots: LineupSlot[]; expectedSlots: LineupSlot[] },
      { onSuccess: () => void },
    ];
    const { slots } = vars;
    // The save names the lineup the edit began from, so a change made elsewhere is refused.
    expect(vars.expectedSlots).toEqual(SAVED);
    expect(slots[0]).toEqual({ batting_order: 1, player_id: 'a-10', fielding_position: 'P' });
    expect(slots).toHaveLength(9);
    options.onSuccess();
    expect(mockBack).toHaveBeenCalled();
  });

  it('keeps Save disabled while the lineup breaks the rules', async () => {
    setup('awayManager', { saved: {} });
    const ui = await render(<LineupScreen />);
    expect(ui.getByLabelText('Save lineup').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(ui.getByLabelText('Save lineup'));
    expect(mutate).not.toHaveBeenCalled();
    expect(ui.queryByLabelText('Clear lineup')).toBeNull();
  });

  it('clears the lineup after a confirmation, with an empty save', async () => {
    setup('commissioner');
    const ui = await render(<LineupScreen />);
    await fireEvent.press(ui.getByLabelText('Clear lineup'));
    expect(mutate).not.toHaveBeenCalled();
    const [options, onConfirm] = (confirmDestructive as jest.Mock).mock.calls[0];
    expect(options).toMatchObject({ title: 'Clear this lineup?', confirmLabel: 'Clear lineup' });
    await act(async () => onConfirm());
    expect(mutate).toHaveBeenCalledWith({ slots: [], expectedSlots: SAVED }, expect.anything());
  });

  it('shows a refused save as plain text', async () => {
    setup('awayTeamAdmin', {
      save: { isError: true, error: { code: '55000', message: 'lineups can be changed only while the game is scheduled' } },
    });
    const ui = await render(<LineupScreen />);
    expect(
      ui.getByText('Lineups can be changed only while the game is scheduled. This game has started or been moved.')
    ).toBeTruthy();
    expect(ui.queryByText(/only while the game is scheduled$/)).toBeNull();
  });

  it('explains a lineup that was changed by someone else (40001)', async () => {
    setup('awayTeamAdmin', {
      save: { isError: true, error: { code: '40001', message: 'lineup changed' } },
    });
    const ui = await render(<LineupScreen />);
    expect(ui.getByText('Someone else changed this lineup. Go back, open the lineup again and redo your changes.')).toBeTruthy();
    expect(ui.queryByText(/lineup changed/)).toBeNull();
  });

  // The away lineup: its own staff and league staff edit it; the scorer (home) team's staff and a
  // viewer only read it, as save_lineup decides.
  it.each(['viewer', 'homeTeamAdmin', 'homeManager', 'leagueAdmin', 'commissioner', 'awayManager'] as const)(
    'lets a %s edit the away lineup or not as save_lineup would',
    async (persona) => {
      setup(persona);
      const ui = await render(<LineupScreen />);
      if (persona === 'viewer' || persona === 'homeTeamAdmin' || persona === 'homeManager') {
        expect(ui.getByLabelText('View only')).toBeTruthy();
        expect(ui.queryByLabelText('Save lineup')).toBeNull();
      } else {
        expect(ui.getByLabelText('Save lineup')).toBeTruthy();
      }
    }
  );

  it("gives a non-editor a read-only view of the saved lineup: the away team admin on the home team's", async () => {
    mockParams = { id: 'g1', teamId: 'home' };
    setup('awayTeamAdmin', { saved: { home: SAVED.slice(0, 1) } });
    const ui = await render(<LineupScreen />);
    expect(ui.getByLabelText('View only')).toBeTruthy();
    expect(ui.getByText('1. Pat P1 #1 · P')).toBeTruthy();
    expect(ui.queryByLabelText('Save lineup')).toBeNull();
    expect(ui.queryByLabelText('Clear lineup')).toBeNull();
    expect(ui.queryByLabelText('Batting slot 1')).toBeNull();
  });

  it('locks an editor out once the game is not scheduled', async () => {
    setup('commissioner', { status: 'in_progress' });
    const ui = await render(<LineupScreen />);
    expect(ui.getByText('Lineups can be changed only while the game is scheduled.')).toBeTruthy();
    expect(ui.queryByLabelText('Save lineup')).toBeNull();
    expect(ui.queryByLabelText('Clear lineup')).toBeNull();
  });

  it("lets an editor only clear a postponed game's lineup, after a confirmation", async () => {
    setup('awayTeamAdmin', { status: 'postponed' });
    const ui = await render(<LineupScreen />);
    expect(ui.getByText(/This game is postponed: its lineup can be cleared/)).toBeTruthy();
    expect(ui.queryByLabelText('Save lineup')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Clear lineup'));
    expect(mutate).not.toHaveBeenCalled();
    const [options, onConfirm] = (confirmDestructive as jest.Mock).mock.calls[0];
    expect(options).toMatchObject({ title: 'Clear this lineup?', confirmLabel: 'Clear lineup' });
    await act(async () => onConfirm());
    expect(mutate).toHaveBeenCalledWith({ slots: [], expectedSlots: SAVED });
  });

  it("offers no clear on a postponed game to someone who may not edit, or with nothing saved", async () => {
    setup('viewer', { status: 'postponed' });
    const viewer = await render(<LineupScreen />);
    expect(viewer.queryByLabelText('Clear lineup')).toBeNull();

    setup('awayTeamAdmin', { status: 'postponed', saved: {} });
    const empty = await render(<LineupScreen />);
    expect(empty.queryByLabelText('Clear lineup')).toBeNull();
  });

  it('says so when the saved lineup has players no longer on the roster', async () => {
    setup('awayTeamAdmin', {
      saved: { away: [...SAVED.slice(0, 8), { batting_order: 9, player_id: 'gone', fielding_position: 'RF' }] },
    });
    const ui = await render(<LineupScreen />);
    expect(
      ui.getByText("1 saved player is no longer on this team's roster. Pick someone for that slot.")
    ).toBeTruthy();
    expect(ui.getByLabelText('Save lineup').props.accessibilityState.disabled).toBe(true);
  });

  it('refuses a team that is not in the game', async () => {
    mockParams = { id: 'g1', teamId: 'other' };
    setup('commissioner');
    const ui = await render(<LineupScreen />);
    expect(ui.getByText('Team not in this game')).toBeTruthy();
  });
});
