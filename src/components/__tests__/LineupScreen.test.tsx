import { act, fireEvent, render } from '@testing-library/react-native';
import { useState } from 'react';

import LineupScreen from '@/app/game/[id]/lineup';
import { LineupBuilder } from '@/components/lineup-editor';
import { confirmDestructive } from '@/lib/confirm';
import { useDefaultLineup } from '@/lib/default-lineup-api';
import { useGameRoster, useGameTeams, useLineupSlots, useSaveLineup } from '@/lib/game-api';
import { emptyDraft, type DraftSlot, type LineupSlot } from '@/lib/lineup';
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
jest.mock('@/lib/default-lineup-api', () => ({ useDefaultLineup: jest.fn() }));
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
  (useDefaultLineup as jest.Mock).mockReturnValue({ data: null });
});

describe('LineupScreen', () => {
  it('reads the roster of the game season and saves the edited slots', async () => {
    setup('scorer');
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
    setup('scorer', { saved: {} });
    const ui = await render(<LineupScreen />);
    expect(ui.getByText(/slots still need a player and a position/)).toBeTruthy();
    expect(ui.getByText('Every fielding position needs a player. Missing: P, C, 1B, 2B, 3B, SS, LF, CF, RF.')).toBeTruthy();
    expect(ui.getByLabelText('Save lineup').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(ui.getByLabelText('Save lineup'));
    expect(mutate).not.toHaveBeenCalled();
    expect(ui.queryByLabelText('Clear lineup')).toBeNull();
  });

  it('clears the lineup after a confirmation, with an empty save', async () => {
    setup('owner');
    const ui = await render(<LineupScreen />);
    await fireEvent.press(ui.getByLabelText('Clear lineup'));
    expect(mutate).not.toHaveBeenCalled();
    const [options, onConfirm] = (confirmDestructive as jest.Mock).mock.calls[0];
    expect(options).toMatchObject({ title: 'Clear this lineup?', confirmLabel: 'Clear lineup' });
    await act(async () => onConfirm());
    expect(mutate).toHaveBeenCalledWith({ slots: [], expectedSlots: SAVED }, expect.anything());
  });

  it('shows a refused save as plain text', async () => {
    setup('scorer', {
      save: { isError: true, error: { code: '55000', message: 'lineups can be changed only while the game is scheduled' } },
    });
    const ui = await render(<LineupScreen />);
    expect(
      ui.getByText('Lineups can be changed only while the game is scheduled. This game has started or been moved.')
    ).toBeTruthy();
    expect(ui.queryByText(/only while the game is scheduled$/)).toBeNull();
  });

  it('explains a lineup that was changed by someone else (40001)', async () => {
    setup('scorer', {
      save: { isError: true, error: { code: '40001', message: 'lineup changed' } },
    });
    const ui = await render(<LineupScreen />);
    expect(ui.getByText('Someone else changed this lineup. Go back, open the lineup again and redo your changes.')).toBeTruthy();
    expect(ui.queryByText(/lineup changed/)).toBeNull();
  });

  // Owners and scorers edit either lineup; a viewer only reads it, as save_lineup decides.
  it.each(['viewer', 'scorer', 'owner', 'originalOwner'] as const)(
    'lets a %s edit the away lineup or not as save_lineup would',
    async (persona) => {
      setup(persona);
      const ui = await render(<LineupScreen />);
      if (persona === 'viewer') {
        expect(ui.getByLabelText('View only')).toBeTruthy();
        expect(ui.queryByLabelText('Save lineup')).toBeNull();
      } else {
        expect(ui.getByLabelText('Save lineup')).toBeTruthy();
      }
    }
  );

  it("gives a non-editor a read-only view of the saved lineup: a viewer", async () => {
    mockParams = { id: 'g1', teamId: 'home' };
    setup('viewer', { saved: { home: SAVED.slice(0, 1) } });
    const ui = await render(<LineupScreen />);
    expect(ui.getByLabelText('View only')).toBeTruthy();
    expect(ui.getByText('1. Pat P1 #1 · P')).toBeTruthy();
    expect(ui.queryByLabelText('Save lineup')).toBeNull();
    expect(ui.queryByLabelText('Clear lineup')).toBeNull();
    expect(ui.queryByLabelText('Batting slot 1')).toBeNull();
  });

  it('locks an editor out once the game is not scheduled', async () => {
    setup('owner', { status: 'in_progress' });
    const ui = await render(<LineupScreen />);
    expect(ui.getByText('Lineups can be changed only while the game is scheduled.')).toBeTruthy();
    expect(ui.queryByLabelText('Save lineup')).toBeNull();
    expect(ui.queryByLabelText('Clear lineup')).toBeNull();
  });

  it("lets an editor only clear a postponed game's lineup, after a confirmation", async () => {
    setup('scorer', { status: 'postponed' });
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

    setup('scorer', { status: 'postponed', saved: {} });
    const empty = await render(<LineupScreen />);
    expect(empty.queryByLabelText('Clear lineup')).toBeNull();
  });

  it('says so when the saved lineup has players no longer on the roster', async () => {
    setup('scorer', {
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
    setup('owner');
    const ui = await render(<LineupScreen />);
    expect(ui.getByText('Team not in this game')).toBeTruthy();
  });
});

describe('auto-advance', () => {
  const CANDIDATES = [
    { entryId: 'e-a', playerId: 'A', firstName: 'Al', lastName: 'A', jerseyNumber: null, primaryPosition: 'SS', bats: null, throws: null },
    { entryId: 'e-b', playerId: 'B', firstName: 'Bo', lastName: 'B', jerseyNumber: null, primaryPosition: null, bats: null, throws: null },
    { entryId: 'e-c', playerId: 'C', firstName: 'Cy', lastName: 'C', jerseyNumber: null, primaryPosition: 'CF', bats: null, throws: null },
    ...Array.from({ length: 6 }, (_, i) => ({
      entryId: `e-x${i}`,
      playerId: `X${i}`,
      firstName: `X${i}`,
      lastName: 'X',
      jerseyNumber: null,
      primaryPosition: 'LF',
      bats: null,
      throws: null,
    })),
  ];

  function Harness({ initial }: { initial?: DraftSlot[] }) {
    const [draft, setDraft] = useState<DraftSlot[]>(initial ?? emptyDraft());
    return <LineupBuilder candidates={CANDIDATES} value={draft} onChange={setDraft} />;
  }

  const expanded = (ui: Awaited<ReturnType<typeof render>>, n: number) =>
    ui.getByLabelText(`Batting slot ${n}`).props.accessibilityState.expanded;

  it('picks a player with a usual position: slot 1 collapses, slot 2 opens', async () => {
    const ui = await render(<Harness />);
    await fireEvent.press(ui.getByLabelText('Slot 1 player Al A'));
    expect(expanded(ui, 1)).toBe(false);
    expect(expanded(ui, 2)).toBe(true);
  });

  it('picks a player with no usual position: slot stays open until a position is chosen', async () => {
    const ui = await render(<Harness />);
    await fireEvent.press(ui.getByLabelText('Slot 1 player Bo B'));
    expect(expanded(ui, 1)).toBe(true);
    await fireEvent.press(ui.getByLabelText('Position for slot 1 C'));
    expect(expanded(ui, 2)).toBe(true);
    expect(expanded(ui, 1)).toBe(false);
  });

  it('editing a filled slot never advances', async () => {
    const ui = await render(<Harness />);
    await fireEvent.press(ui.getByLabelText('Slot 1 player Al A'));
    await fireEvent.press(ui.getByLabelText('Batting slot 1'));
    expect(expanded(ui, 1)).toBe(true);
    await fireEvent.press(ui.getByLabelText('Position for slot 1 2B'));
    expect(expanded(ui, 1)).toBe(true);
    expect(expanded(ui, 2)).toBe(false);
  });

  it('advances to the next unfilled slot, not just the next index', async () => {
    const initial = emptyDraft();
    initial[3] = { player_id: 'X0', fielding_position: 'LF' };
    const ui = await render(<Harness initial={initial} />);
    await fireEvent.press(ui.getByLabelText('Slot 1 player Al A'));
    await fireEvent.press(ui.getByLabelText('Slot 2 player Cy C'));
    await fireEvent.press(ui.getByLabelText('Batting slot 1'));
    await fireEvent.press(ui.getByLabelText('Batting slot 1'));
    await fireEvent.press(ui.getByLabelText('Batting slot 3'));
    await fireEvent.press(ui.getByLabelText('Slot 3 player Bo B'));
    await fireEvent.press(ui.getByLabelText('Position for slot 3 C'));
    expect(expanded(ui, 4)).toBe(false);
    expect(expanded(ui, 5)).toBe(true);
  });

  it('a filled slot 1 that starts open does not advance when its position changes', async () => {
    const initial = emptyDraft();
    initial[0] = { player_id: 'A', fielding_position: 'SS' };
    const ui = await render(<Harness initial={initial} />);
    expect(expanded(ui, 1)).toBe(true);
    await fireEvent.press(ui.getByLabelText('Position for slot 1 2B'));
    expect(expanded(ui, 1)).toBe(true);
    expect(expanded(ui, 2)).toBe(false);
  });

  it('wraps to an earlier unfilled slot and closes everything when none remain', async () => {
    const filled: DraftSlot[] = Array.from({ length: 9 }, (_, i) => ({
      player_id: `X${i}`,
      fielding_position: 'LF',
    }));
    filled[1] = { player_id: null, fielding_position: null };
    filled[8] = { player_id: null, fielding_position: null };
    const ui = await render(<Harness initial={filled} />);
    await fireEvent.press(ui.getByLabelText('Batting slot 9'));
    await fireEvent.press(ui.getByLabelText('Slot 9 player Al A'));
    expect(expanded(ui, 2)).toBe(true);
    await fireEvent.press(ui.getByLabelText('Slot 2 player Cy C'));
    for (let n = 1; n <= 9; n++) expect(expanded(ui, n)).toBe(false);
  });

  describe('Use default lineup', () => {
    const DEFAULT: DraftSlot[] = [
      { player_id: 'a-3', fielding_position: 'P' },
      { player_id: 'a-4', fielding_position: 'C' },
      { player_id: 'gone', fielding_position: '1B' },
    ];

    it('fills the empty slots from the default and does not run by itself', async () => {
      (useDefaultLineup as jest.Mock).mockReturnValue({ data: DEFAULT });
      setup('scorer', { saved: {} });
      const ui = await render(<LineupScreen />);
      expect(useDefaultLineup).toHaveBeenCalledWith('away');
      expect(ui.getByText('1. Choose a player')).toBeTruthy();

      await fireEvent.press(ui.getByLabelText('Use default lineup'));
      expect(ui.getByText('1. Pat P3 · P')).toBeTruthy();
      expect(ui.getByText('2. Pat P4 · C')).toBeTruthy();
      // The default's third player is not on the roster: the slot stays empty.
      expect(ui.getByText('3. Choose a player')).toBeTruthy();
    });

    it('opens no filled slot after a full default, and editing one then does not advance', async () => {
      const full: DraftSlot[] = NINE.map((fielding_position, i) => ({ player_id: `a-${i + 1}`, fielding_position }));
      (useDefaultLineup as jest.Mock).mockReturnValue({ data: full });
      setup('scorer', { saved: {} });
      const ui = await render(<LineupScreen />);
      // Slot 1 starts open (empty); the default then fills it from outside the builder.
      await fireEvent.press(ui.getByLabelText('Use default lineup'));
      for (let n = 1; n <= 9; n++) expect(expanded(ui, n)).toBe(false);

      await fireEvent.press(ui.getByLabelText('Batting slot 1'));
      expect(expanded(ui, 1)).toBe(true);
      await fireEvent.press(ui.getByLabelText('Slot 1 player #10 Pat P10'));
      expect(expanded(ui, 1)).toBe(true);
      expect(expanded(ui, 2)).toBe(false);
    });

    it('opens the first still-empty slot after a partial default', async () => {
      (useDefaultLineup as jest.Mock).mockReturnValue({ data: DEFAULT });
      setup('scorer', { saved: {} });
      const ui = await render(<LineupScreen />);
      await fireEvent.press(ui.getByLabelText('Use default lineup'));
      // The default's first two slots are filled; its third player is off the roster.
      expect(expanded(ui, 1)).toBe(false);
      expect(expanded(ui, 2)).toBe(false);
      expect(expanded(ui, 3)).toBe(true);
    });

    it('is not shown when the team has no default, or to a viewer', async () => {
      setup('scorer', { saved: {} });
      const none = await render(<LineupScreen />);
      expect(none.queryByLabelText('Use default lineup')).toBeNull();

      (useDefaultLineup as jest.Mock).mockReturnValue({ data: DEFAULT });
      setup('viewer');
      const viewer = await render(<LineupScreen />);
      expect(viewer.queryByLabelText('Use default lineup')).toBeNull();
    });

    it('skips a default player already in the other lineup', async () => {
      (useDefaultLineup as jest.Mock).mockReturnValue({ data: DEFAULT });
      setup('scorer', {
        saved: { away: [], home: [{ batting_order: 1, player_id: 'a-3', fielding_position: 'P' }] },
      });
      const ui = await render(<LineupScreen />);
      await fireEvent.press(ui.getByLabelText('Use default lineup'));
      expect(ui.getByText('1. Choose a player')).toBeTruthy();
      expect(ui.getByText('2. Pat P4 · C')).toBeTruthy();
    });
  });
});
