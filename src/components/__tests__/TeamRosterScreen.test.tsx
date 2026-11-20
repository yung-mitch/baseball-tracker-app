import { fireEvent, render, waitFor } from '@testing-library/react-native';

import NewPlayerScreen from '@/app/(tabs)/rosters/new-player';
import TeamScreen from '@/app/(tabs)/rosters/team/[id]';
import { useDefaultLineup } from '@/lib/default-lineup-api';
import { useLightRoster } from '@/lib/game-api';
import { useLeague } from '@/lib/league-context';
import { NOT_ALLOWED_MESSAGE } from '@/lib/league-settings';
import { JERSEY_MESSAGE, PlayerNotRosteredError } from '@/lib/roster';
import {
  useCreatePlayer,
  useTeamRoster,
  useTeams,
  useUpdateRosterEntry,
  type RosterEntry,
} from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import type { SeasonRow } from '@/lib/seasons';
import { useSeasons } from '@/lib/seasons-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = { id: 'away' };

jest.mock('expo-router', () => ({
  // Renders the header buttons, so the new player form's Save can be pressed.
  Stack: {
    Screen: ({ options }: { options?: { headerLeft?: () => React.ReactNode; headerRight?: () => React.ReactNode } }) => {
      const React = jest.requireActual<typeof import('react')>('react');
      return React.createElement(React.Fragment, null, options?.headerLeft?.(), options?.headerRight?.());
    },
  },
  useLocalSearchParams: () => mockParams,
  // A form opened from another screen: its stack has history, so Back goes back.
  useNavigation: () => ({ getState: () => ({ type: 'stack', index: 1 }), getParent: () => undefined }),
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/game-api', () => ({ ...jest.requireActual('@/lib/game-api'), useLightRoster: jest.fn() }));
jest.mock('@/lib/default-lineup-api', () => ({ useDefaultLineup: jest.fn() }));
jest.mock('@/lib/seasons-api', () => ({ useSeasons: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  useTeams: jest.fn(),
  useTeamRoster: jest.fn(),
  useUpdateRosterEntry: jest.fn(),
  useCreatePlayer: jest.fn(),
}));

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

const TEAMS = [
  { id: 'home', name: 'Bears', shortName: null, abbreviation: 'BEA', primaryColor: null, secondaryColor: null },
  { id: 'away', name: 'Tigers', shortName: null, abbreviation: 'TIG', primaryColor: null, secondaryColor: null },
];

const SEASONS: SeasonRow[] = [
  { id: 'cur', name: '2026 Season', startsOn: '2026-04-01', endsOn: null, isCurrent: true, archivedAt: null },
  { id: 'next', name: '2027 Season', startsOn: null, endsOn: null, isCurrent: false, archivedAt: null },
  { id: 'old', name: '2025 Season', startsOn: '2025-04-01', endsOn: null, isCurrent: false, archivedAt: '2025-08-01T00:00:00Z' },
];

const entry = (id: string, patch: Partial<RosterEntry> = {}): RosterEntry => ({
  entryId: id,
  playerId: `p-${id}`,
  firstName: 'Ann',
  lastName: id,
  jerseyNumber: '7',
  primaryPosition: 'SS',
  bats: null,
  throws: null,
  teamId: 'away',
  seasonId: 'cur',
  active: true,
  activeElsewhere: false,
  ...patch,
});

const ok = (data: unknown) => ({ isPending: false, isError: false, data, error: null, refetch: jest.fn(), isRefetching: false });

const updateEntry = jest.fn();
const createPlayer = jest.fn();

function roster(entries: RosterEntry[]) {
  (useTeamRoster as jest.Mock).mockReturnValue(ok(entries));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'away' };
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  (useCurrentSeason as jest.Mock).mockReturnValue(ok({ id: 'cur', name: '2026 Season', leagueId: 'L' }));
  (useSeasons as jest.Mock).mockReturnValue(ok(SEASONS));
  updateEntry.mockResolvedValue(undefined);
  createPlayer.mockResolvedValue('p-new');
  (useUpdateRosterEntry as jest.Mock).mockReturnValue({ mutateAsync: updateEntry, isPending: false });
  (useCreatePlayer as jest.Mock).mockReturnValue({ mutateAsync: createPlayer, isPending: false });
  roster([entry('Ace'), entry('Bench', { jerseyNumber: '9', active: false })]);
  (useLightRoster as jest.Mock).mockReturnValue(ok([]));
  (useDefaultLineup as jest.Mock).mockReturnValue(ok(null));
});

describe.each(['viewer', 'scorer'] as const)('as %s', (persona) => {
  it('shows the roster, inactive players marked, with no edit controls', async () => {
    as(persona);
    const ui = await render(<TeamScreen />);

    expect(ui.getByText('#7 Ann Ace · SS')).toBeTruthy();
    expect(ui.getByText('#9 Ann Bench · SS · Inactive')).toBeTruthy();
    expect(ui.getByText('2026 Season')).toBeTruthy();
    expect(ui.queryByLabelText(/^Edit #7/)).toBeNull();
    expect(ui.queryByLabelText('Add player')).toBeNull();
    expect(ui.queryByLabelText('Add existing player')).toBeNull();
    // Only staff choose the season.
    expect(ui.queryByLabelText('2026 Season (current)')).toBeNull();
    expect(ui.queryByLabelText('2025 Season (archived)')).toBeNull();
  });

  it('opens the player page from a row, not an edit sheet', async () => {
    as(persona);
    const ui = await render(<TeamScreen />);

    await fireEvent.press(ui.getByLabelText('#7 Ann Ace · SS'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/rosters/player/[id]', params: { id: 'p-Ace' } });
    expect(ui.queryByLabelText('Jersey number')).toBeNull();
  });
});

describe('as an owner', () => {
  beforeEach(() => as('owner'));

  it('edits the jersey and the active flag in the current season', async () => {
    const ui = await render(<TeamScreen />);

    await fireEvent.press(ui.getByLabelText('Edit #7 Ann Ace · SS'));
    await fireEvent.changeText(ui.getByLabelText('Jersey number'), '00');
    await fireEvent(ui.getByLabelText('Active'), 'valueChange', false);
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(updateEntry).toHaveBeenCalledWith({ entryId: 'Ace', jerseyNumber: '00', primaryPosition: 'SS', active: false })
    );
    await waitFor(() => expect(ui.queryByLabelText('Jersey number')).toBeNull());
  });

  it('checks the jersey before saving', async () => {
    const ui = await render(<TeamScreen />);

    await fireEvent.press(ui.getByLabelText('Edit #7 Ann Ace · SS'));
    await fireEvent.changeText(ui.getByLabelText('Jersey number'), '1234');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(ui.getByText(JERSEY_MESSAGE)).toBeTruthy();
    expect(updateEntry).not.toHaveBeenCalled();
  });

  it('shows a refused save as plain text', async () => {
    updateEntry.mockRejectedValue({ code: '42501', message: 'new row violates row-level security policy' });
    const ui = await render(<TeamScreen />);

    await fireEvent.press(ui.getByLabelText('Edit #7 Ann Ace · SS'));
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(await ui.findByText(NOT_ALLOWED_MESSAGE)).toBeTruthy();
    expect(ui.queryByText(/row-level security/)).toBeNull();
  });

  it('adds a new or an existing player', async () => {
    const ui = await render(<TeamScreen />);

    await fireEvent.press(ui.getByLabelText('Add player'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/rosters/new-player', params: { teamId: 'away' } });
    await fireEvent.press(ui.getByLabelText('Add existing player'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/rosters/add-to-roster', params: { teamId: 'away' } });
  });
});

describe.each(['originalOwner', 'owner'] as const)('as %s', (persona) => {
  beforeEach(() => as(persona));

  it('picks the season, archived ones included, and reads that roster', async () => {
    const ui = await render(<TeamScreen />);

    expect(useTeamRoster).toHaveBeenLastCalledWith('away', undefined);
    // Each chip is named by the season alone (names already say "Season").
    expect(ui.getByLabelText('2026 Season (current)').props.accessibilityState).toMatchObject({ selected: true });
    expect(ui.getByLabelText('2027 Season')).toBeTruthy();
    expect(ui.queryByText(/Season 20\d\d Season/)).toBeNull();

    roster([entry('Old', { seasonId: 'old' })]);
    await fireEvent.press(ui.getByLabelText('2025 Season (archived)'));

    expect(useTeamRoster).toHaveBeenLastCalledWith('away', 'old');
    expect(ui.getByLabelText('2025 Season (archived)').props.accessibilityState).toMatchObject({ selected: true });
    // Staff may still correct an archived season's entries, but both add flows write into the
    // current season, so they are hidden.
    expect(ui.getByLabelText('Edit #7 Ann Old · SS')).toBeTruthy();
    expect(ui.queryByLabelText('Add player')).toBeNull();
    expect(ui.queryByLabelText('Add existing player')).toBeNull();
  });

  it('reactivates a player who is active on another team', async () => {
    roster([entry('Bench', { active: false, activeElsewhere: true })]);
    const ui = await render(<TeamScreen />);

    await fireEvent.press(ui.getByLabelText('Edit #7 Ann Bench · SS · Inactive'));
    await fireEvent(ui.getByLabelText('Active'), 'valueChange', true);
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() => expect(updateEntry).toHaveBeenCalledWith(expect.objectContaining({ entryId: 'Bench', active: true })));
  });
});

describe('roster errors', () => {
  it('shows a roster load failure as plain text under the team header', async () => {
    as('owner');
    (useTeamRoster as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      data: undefined,
      error: { code: 'PGRST301', message: 'JWT expired' },
      refetch: jest.fn(),
    });
    const ui = await render(<TeamScreen />);

    expect(ui.getByText('Could not load the roster.')).toBeTruthy();
    expect(ui.queryByText('JWT expired')).toBeNull();
    expect(ui.getByLabelText('Edit')).toBeTruthy();
  });
});

describe('New player form', () => {
  beforeEach(() => {
    as('owner');
    mockParams = { teamId: 'away' };
  });

  it('checks the names before saving', async () => {
    const ui = await render(<NewPlayerScreen />);

    await fireEvent.changeText(ui.getByLabelText('First name'), 'x'.repeat(41));
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(ui.getByText('Enter a first name of 1 to 40 characters.')).toBeTruthy();
    expect(createPlayer).not.toHaveBeenCalled();
  });

  it('shows a half-saved player (created, not rostered), stays open and turns Save off', async () => {
    const message =
      'Ann Lee was added to the league\'s players, but not to this roster. You don\'t have permission to do that. Don\'t create them again: use "Add existing player" to put Ann Lee on the roster.';
    createPlayer.mockRejectedValue(new PlayerNotRosteredError(message, 'p-1'));
    const ui = await render(<NewPlayerScreen />);

    await fireEvent.changeText(ui.getByLabelText('First name'), 'Ann');
    await fireEvent.changeText(ui.getByLabelText('Last name'), 'Lee');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(await ui.findByText(message)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();

    // Saving again would create the same player twice: Save is off and the fields are locked.
    expect(ui.getByLabelText('Save').props.accessibilityState).toMatchObject({ disabled: true });
    expect(ui.getByLabelText('First name').props.editable).toBe(false);
    await fireEvent.press(ui.getByLabelText('Save'));
    expect(createPlayer).toHaveBeenCalledTimes(1);
    expect(ui.getByLabelText('Close')).toBeTruthy();
  });

  it('"Save and add another" saves, empties the form and stays open', async () => {
    createPlayer.mockResolvedValue({ id: 'p-1' });
    const ui = await render(<NewPlayerScreen />);

    await fireEvent.changeText(ui.getByLabelText('First name'), 'Ann');
    await fireEvent.changeText(ui.getByLabelText('Last name'), 'Lee');
    await fireEvent.changeText(ui.getByLabelText('Jersey number (optional)'), '7');
    await fireEvent.press(ui.getByLabelText('Save and add another'));

    expect(await ui.findByText('Added Ann Lee. Enter the next player.')).toBeTruthy();
    expect(createPlayer).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: 'away', firstName: 'Ann', lastName: 'Lee', jerseyNumber: '7' })
    );
    expect(mockBack).not.toHaveBeenCalled();
    expect(ui.getByLabelText('First name').props.value).toBe('');
    expect(ui.getByLabelText('Jersey number (optional)').props.value).toBe('');
    // No errors on the empty form until the next save.
    expect(ui.queryByText('Enter a first name of 1 to 40 characters.')).toBeNull();
  });

  it('keeps Save on after an ordinary failure, so the user can retry', async () => {
    createPlayer.mockRejectedValue(new Error('Network request failed'));
    const ui = await render(<NewPlayerScreen />);

    await fireEvent.changeText(ui.getByLabelText('First name'), 'Ann');
    await fireEvent.changeText(ui.getByLabelText('Last name'), 'Lee');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(await ui.findByText('Could not save the player.')).toBeTruthy();
    expect(ui.getByLabelText('Save').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('shows a database refusal as plain text', async () => {
    createPlayer.mockRejectedValue({ code: '42501', message: 'new row violates row-level security policy for table "players"' });
    const ui = await render(<NewPlayerScreen />);

    await fireEvent.changeText(ui.getByLabelText('First name'), 'Ann');
    await fireEvent.changeText(ui.getByLabelText('Last name'), 'Lee');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(await ui.findByText(NOT_ALLOWED_MESSAGE)).toBeTruthy();
    expect(ui.queryByText(/row-level security/)).toBeNull();
  });
});

const NINE_PLAYERS = Array.from({ length: 9 }, (_, i) => entry(`N${i}`, { jerseyNumber: String(i + 1) }));

describe('the default lineup section', () => {
  beforeEach(() => roster(NINE_PLAYERS));

  it('shows a hint instead of the button until the roster has nine available players', async () => {
    as('owner');
    roster(NINE_PLAYERS.slice(0, 8));
    const ui = await render(<TeamScreen />);
    expect(ui.getByText("Add at least 9 players to this team's roster to set a default lineup.")).toBeTruthy();
    expect(ui.queryByLabelText('Set default lineup')).toBeNull();
  });

  it.each(['scorer', 'owner'] as const)('is offered to a %s, opening the editor', async (persona) => {
    as(persona);
    const ui = await render(<TeamScreen />);
    expect(useDefaultLineup).toHaveBeenCalledWith('away');
    expect(ui.getByText('Default lineup')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Set default lineup'));
    expect(mockPush).toHaveBeenCalledWith('/rosters/team/away/default-lineup');
  });

  it('says it is set once the team has one', async () => {
    as('scorer');
    (useDefaultLineup as jest.Mock).mockReturnValue(ok([{ player_id: 'p-Ace', fielding_position: 'P' }]));
    const ui = await render(<TeamScreen />);
    expect(ui.getByLabelText('Edit default lineup')).toBeTruthy();
  });

  it('is hidden from a viewer', async () => {
    as('viewer');
    const ui = await render(<TeamScreen />);
    expect(ui.queryByText('Default lineup')).toBeNull();
    expect(ui.queryByLabelText('Set default lineup')).toBeNull();
  });

  it('is hidden on a name-only team', async () => {
    as('owner');
    mockParams = { id: 'walkup' };
    (useTeams as jest.Mock).mockReturnValue(
      ok([{ id: 'walkup', name: 'Walk-ups', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null, kind: 'name_only' }])
    );
    const ui = await render(<TeamScreen />);
    expect(ui.queryByText('Default lineup')).toBeNull();
  });
});

describe('a name-only team', () => {
  const NAME_ONLY = [
    ...TEAMS,
    { id: 'walkup', name: 'Walk-ups', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null, kind: 'name_only' },
  ];
  const pick = (id: string, patch: Record<string, unknown>) => ({
    playerId: id, firstName: null, lastName: null, jersey: null, lastSeen: '2026-06-01', ...patch,
  });

  beforeEach(() => {
    mockParams = { id: 'walkup' };
    (useTeams as jest.Mock).mockReturnValue(ok(NAME_ONLY));
    roster([]);
    (useLightRoster as jest.Mock).mockReturnValue(
      ok([pick('l1', { jersey: '7' }), pick('l2', { firstName: 'Jake', jersey: '12' }), pick('l3', { firstName: 'Sam', lastName: 'Roe' })])
    );
  });

  it.each(['owner', 'originalOwner'] as const)('lists its light players read-only, with no Add player, for the %s', async (persona) => {
    as(persona);
    const ui = await render(<TeamScreen />);

    expect(useLightRoster).toHaveBeenCalledWith('walkup');
    expect(ui.getByText('Name only')).toBeTruthy();
    expect(ui.getByText('#7')).toBeTruthy();
    expect(ui.getByText('Jake #12')).toBeTruthy();
    expect(ui.getByText('Sam Roe')).toBeTruthy();
    expect(ui.queryByLabelText('Add player')).toBeNull();
    expect(ui.queryByText('Add player')).toBeNull();
    expect(ui.queryByLabelText('Add existing player')).toBeNull();
    // Read-only: no edit sheet opens.
    await fireEvent.press(ui.getByText('#7'));
    expect(ui.queryByLabelText('Jersey number')).toBeNull();
  });

  it('says so when no one has been named yet', async () => {
    as('owner');
    (useLightRoster as jest.Mock).mockReturnValue(ok([]));
    const ui = await render(<TeamScreen />);

    expect(ui.getByText('No players named yet')).toBeTruthy();
    expect(ui.queryByText('Add player')).toBeNull();
  });

  it('offers an owner Convert to full roster (D-155), and nobody else', async () => {
    as('owner');
    const ui = await render(<TeamScreen />);
    await fireEvent.press(ui.getByLabelText('Convert to full roster'));
    expect(mockPush).toHaveBeenCalledWith('/rosters/team/walkup/convert');

    as('scorer');
    await ui.rerender(<TeamScreen />);
    expect(ui.queryByLabelText('Convert to full roster')).toBeNull();
  });

  it('keeps Add player on a rostered team for the owner', async () => {
    as('owner');
    mockParams = { id: 'away' };
    const ui = await render(<TeamScreen />);

    expect(ui.queryByText('Name only')).toBeNull();
    expect(ui.getByLabelText('Add player')).toBeTruthy();
  });
});
