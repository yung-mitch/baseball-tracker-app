import { fireEvent, render } from '@testing-library/react-native';

import DefaultLineupScreen from '@/app/(tabs)/rosters/team/[id]/default-lineup';
import { confirmDestructive } from '@/lib/confirm';
import { useClearDefaultLineup, useDefaultLineup, useSaveDefaultLineup } from '@/lib/default-lineup-api';
import { useLeague } from '@/lib/league-context';
import { usePlayers, useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockStackIndex = 1;

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'away' }),
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => true }),
  useNavigation: () => ({ getState: () => ({ type: 'stack', index: mockStackIndex }), getParent: () => undefined }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/default-lineup-api', () => ({
  useDefaultLineup: jest.fn(),
  useSaveDefaultLineup: jest.fn(),
  useClearDefaultLineup: jest.fn(),
}));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  useTeams: jest.fn(),
  usePlayers: jest.fn(),
}));

const ok = (data: unknown) => ({ isPending: false, isError: false, data, error: null, refetch: jest.fn() });
const entry = (n: number) => ({
  entryId: `e-${n}`,
  playerId: `a-${n}`,
  firstName: 'Pat',
  lastName: `P${n}`,
  jerseyNumber: String(n),
  primaryPosition: null,
  bats: null,
  throws: null,
  teamId: 'away',
  seasonId: 'cur',
  active: true,
  activeElsewhere: false,
});
const TEAM = { id: 'away', name: 'Tigers', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null, kind: 'rostered' };

// A complete default: a-1..a-9 at the nine fielding positions.
const FULL = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'].map((fielding_position, i) => ({
  player_id: `a-${i + 1}`,
  fielding_position,
}));

const save = jest.fn();
const clear = jest.fn();

function setup(persona: PersonaName, { saved = null as unknown, kind = 'rostered', players = 9 } = {}) {
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
  (useTeams as jest.Mock).mockReturnValue(ok([{ ...TEAM, kind }]));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 'cur', name: '2026', leagueId: 'L' }));
  (usePlayers as jest.Mock).mockReturnValue(ok(Array.from({ length: players }, (_, i) => entry(i + 1))));
  (useDefaultLineup as jest.Mock).mockReturnValue(ok(saved));
  (useSaveDefaultLineup as jest.Mock).mockReturnValue({ mutate: save, isPending: false, isError: false, error: null });
  (useClearDefaultLineup as jest.Mock).mockReturnValue({ mutate: clear, isPending: false, isError: false, error: null });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStackIndex = 1;
});

describe('DefaultLineupScreen', () => {
  it('saves the chosen slots with save_default_lineup, then goes back', async () => {
    setup('scorer', { saved: FULL });
    const ui = await render(<DefaultLineupScreen />);
    expect(usePlayers).toHaveBeenCalledWith('away', 'cur');
    expect(ui.getByLabelText('Save').props.accessibilityState.disabled).toBeFalsy();

    await fireEvent.press(ui.getByLabelText('Save'));

    expect(save).toHaveBeenCalledTimes(1);
    const [vars, options] = save.mock.calls[0] as [
      { teamId: string; slots: { player_id: string | null; fielding_position: string | null }[] },
      { onSuccess: () => void },
    ];
    expect(vars.teamId).toBe('away');
    expect(vars.slots).toHaveLength(9);
    expect(vars.slots).toEqual(FULL);
    options.onSuccess();
    expect(mockBack).toHaveBeenCalled();
  });

  it('starts from the saved default, leaving a player off the roster empty', async () => {
    setup('owner', {
      saved: [
        { player_id: 'a-1', fielding_position: 'P' },
        { player_id: 'gone', fielding_position: 'C' },
      ],
    });
    const ui = await render(<DefaultLineupScreen />);
    expect(ui.getByText('1. Pat P1 · P')).toBeTruthy();
    expect(ui.getByText('2. Choose a player')).toBeTruthy();
  });

  it('keeps Save disabled for a new default until every fielding position is filled', async () => {
    setup('scorer');
    const ui = await render(<DefaultLineupScreen />);
    expect(ui.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(ui.getByLabelText('Slot 1 player #2 Pat P2'));
    expect(ui.getByLabelText('Save').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(ui.getByLabelText('Save'));
    expect(save).not.toHaveBeenCalled();
  });

  it('shows a message, not the editor, when the roster has fewer than nine players', async () => {
    setup('scorer', { players: 8 });
    const ui = await render(<DefaultLineupScreen />);
    expect(ui.getByText("Add at least 9 players to this team's roster to set a default lineup.")).toBeTruthy();
    expect(ui.queryByLabelText('Save')).toBeNull();
  });

  it('shows the lineup problems for a partly filled draft, and says when saved players left', async () => {
    setup('owner', { saved: [{ player_id: 'gone', fielding_position: 'P' }, { player_id: 'a-1', fielding_position: null }] });
    const ui = await render(<DefaultLineupScreen />);
    expect(ui.getByText(/slots still need a player and a position/)).toBeTruthy();
    expect(ui.getByText("1 saved player is no longer on this team's roster. Pick someone for that slot.")).toBeTruthy();
  });

  it('does not count a slot cleared by hand as a player who left', async () => {
    setup('owner', { saved: [{ player_id: 'a-1', fielding_position: 'P' }] });
    const ui = await render(<DefaultLineupScreen />);
    await fireEvent.press(ui.getByLabelText('Slot 1 player #1 Pat P1'));
    expect(ui.queryByText(/no longer on this team's roster/)).toBeNull();
  });

  it('goes to the team when the screen has no stack history, not back to another tab', async () => {
    mockStackIndex = 0;
    setup('scorer', { saved: FULL });
    const ui = await render(<DefaultLineupScreen />);
    await fireEvent.press(ui.getByLabelText('Save'));
    (save.mock.calls[0][1] as { onSuccess: () => void }).onSuccess();
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith('/rosters/team/away');
  });

  it('does not read the default for a viewer', async () => {
    setup('viewer');
    await render(<DefaultLineupScreen />);
    expect(useDefaultLineup).toHaveBeenCalledWith(null);
  });

  it('clears the default after a confirmation', async () => {
    setup('scorer', { saved: [{ player_id: 'a-1', fielding_position: 'P' }] });
    const ui = await render(<DefaultLineupScreen />);
    await fireEvent.press(ui.getByLabelText('Clear'));
    expect(clear).not.toHaveBeenCalled();
    const [, onConfirm] = (confirmDestructive as jest.Mock).mock.calls[0];
    onConfirm();
    expect(clear).toHaveBeenCalledWith({ teamId: 'away' }, expect.anything());
  });

  it('offers no Clear when nothing is saved', async () => {
    setup('scorer');
    const ui = await render(<DefaultLineupScreen />);
    expect(ui.queryByLabelText('Clear')).toBeNull();
  });

  it('shows a refused save as plain text', async () => {
    setup('scorer');
    (useSaveDefaultLineup as jest.Mock).mockReturnValue({
      mutate: save,
      isPending: false,
      isError: true,
      error: { code: '42501', message: 'not allowed' },
    });
    const ui = await render(<DefaultLineupScreen />);
    expect(ui.getByText("You can't set this team's default lineup.")).toBeTruthy();
    expect(ui.queryByText('not allowed')).toBeNull();
  });

  it('blocks a viewer', async () => {
    setup('viewer');
    const ui = await render(<DefaultLineupScreen />);
    expect(ui.getByText("You can't set the default lineup")).toBeTruthy();
    expect(ui.queryByLabelText('Save')).toBeNull();
  });

  it('has no default lineup for a name-only team', async () => {
    setup('owner', { kind: 'name_only' });
    const ui = await render(<DefaultLineupScreen />);
    expect(ui.getByText('No default lineup')).toBeTruthy();
    expect(ui.queryByLabelText('Save')).toBeNull();
  });
});
