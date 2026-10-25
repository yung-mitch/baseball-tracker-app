import { fireEvent, render, waitFor } from '@testing-library/react-native';

import TransferScreen from '@/app/(tabs)/rosters/transfer';
import { useLeague } from '@/lib/league-context';
import {
  ALREADY_ON_TEAM_MESSAGE,
  JERSEY_MESSAGE,
  TRANSFER_SEASON_ARCHIVED_MESSAGE,
  type PlayerHistoryEntry,
} from '@/lib/roster';
import { usePlayer, useTeams, useTransferPlayer, type PlayerDetails } from '@/lib/roster-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: jest.fn(), back: mockBack, replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  useTeams: jest.fn(),
  usePlayer: jest.fn(),
  useTransferPlayer: jest.fn(),
}));

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
const ok = (data: unknown) => ({ isPending: false, isError: false, data, error: null, refetch: jest.fn(), isRefetching: false });

const team = (id: string, name: string) => ({
  id,
  name,
  shortName: null,
  abbreviation: null,
  primaryColor: null,
  secondaryColor: null,
});
const TEAMS = [team('home', 'Bears'), team('away', 'Tigers'), team('third', 'Hawks')];

const entry = (patch: Partial<PlayerHistoryEntry> = {}): PlayerHistoryEntry => ({
  entryId: 'e1',
  teamId: 'away',
  teamName: 'Tigers',
  seasonId: 'cur',
  seasonName: '2026 Season',
  seasonStartsOn: '2026-04-01',
  isCurrent: true,
  archived: false,
  jerseyNumber: '7',
  primaryPosition: 'SS',
  active: true,
  ...patch,
});

const details = (history: PlayerHistoryEntry[]): PlayerDetails => ({
  id: 'p1',
  firstName: 'Ann',
  lastName: 'Ace',
  bats: null,
  throws: null,
  birthdate: null,
  history,
});

const transfer = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { playerId: 'p1', seasonId: 'cur' };
  (useTeams as jest.Mock).mockReturnValue(ok(TEAMS));
  (usePlayer as jest.Mock).mockReturnValue(ok(details([entry()])));
  transfer.mockResolvedValue('new-entry');
  (useTransferPlayer as jest.Mock).mockReturnValue({ mutateAsync: transfer, isPending: false });
});

describe('Transfer screen', () => {
  it.each(['viewer', 'awayTeamAdmin', 'awayManager'] as const)('blocks a %s', async (persona) => {
    as(persona);
    const ui = await render(<TransferScreen />);

    expect(ui.getByText("You can't transfer players")).toBeTruthy();
    expect(ui.queryByLabelText('Transfer')).toBeNull();
    expect(transfer).not.toHaveBeenCalled();
  });

  it.each(['leagueAdmin', 'commissioner'] as const)(
    'lets a %s pick a team, confirm, and moves the player',
    async (persona) => {
      as(persona);
      const ui = await render(<TransferScreen />);

      // The team the player leaves is not offered.
      expect(ui.queryByLabelText('Tigers')).toBeNull();
      expect(ui.getByLabelText('Bears')).toBeTruthy();
      expect(ui.getByLabelText('Transfer')).toBeDisabled(); // nothing to confirm before a team is picked

      await fireEvent.press(ui.getByLabelText('Bears'));
      expect(
        ui.getByText(
          "Move Ann Ace from Tigers to Bears for 2026 Season? They leave Tigers's active roster now. Games already started are not changed."
        )
      ).toBeTruthy();
      await fireEvent.changeText(ui.getByLabelText('Jersey number (optional)'), '00');
      await fireEvent.press(ui.getByLabelText('Position C'));
      await fireEvent.press(ui.getByLabelText('Transfer'));

      await waitFor(() =>
        expect(transfer).toHaveBeenCalledWith({
          playerId: 'p1',
          toTeamId: 'home',
          seasonId: 'cur',
          jerseyNumber: '00',
          primaryPosition: 'C',
        })
      );
      expect(mockBack).toHaveBeenCalled();
    }
  );

  it('sends no jersey or position when they are left blank', async () => {
    as('leagueAdmin');
    const ui = await render(<TransferScreen />);

    await fireEvent.press(ui.getByLabelText('Hawks'));
    await fireEvent.press(ui.getByLabelText('Transfer'));

    await waitFor(() => expect(transfer).toHaveBeenCalledTimes(1));
    const input = transfer.mock.calls[0][0];
    expect(input).toEqual({ playerId: 'p1', toTeamId: 'third', seasonId: 'cur' });
    expect(input.jerseyNumber).toBeUndefined();
    expect(input.primaryPosition).toBeUndefined();
  });

  it('checks the jersey before sending', async () => {
    as('leagueAdmin');
    const ui = await render(<TransferScreen />);

    await fireEvent.press(ui.getByLabelText('Bears'));
    await fireEvent.changeText(ui.getByLabelText('Jersey number (optional)'), 'ab');
    await fireEvent.press(ui.getByLabelText('Transfer'));

    expect(ui.getByText(JERSEY_MESSAGE)).toBeTruthy();
    expect(transfer).not.toHaveBeenCalled();
  });

  it("says they're already on that team for the already-active refusal, and stays open", async () => {
    as('leagueAdmin');
    transfer.mockRejectedValue({ code: '22023', message: 'player p1 is already active on that team' });
    const ui = await render(<TransferScreen />);

    await fireEvent.press(ui.getByLabelText('Bears'));
    await fireEvent.press(ui.getByLabelText('Transfer'));

    expect(await ui.findByText(ALREADY_ON_TEAM_MESSAGE)).toBeTruthy();
    expect(ui.queryByText(/player p1/)).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('does not call another 22023 refusal "already on that team"', async () => {
    as('leagueAdmin');
    transfer.mockRejectedValue({ code: '22023', message: 'team home is deleted' });
    const ui = await render(<TransferScreen />);

    await fireEvent.press(ui.getByLabelText('Bears'));
    await fireEvent.press(ui.getByLabelText('Transfer'));

    expect(await ui.findByText('That team has been deleted. Pick another team.')).toBeTruthy();
    expect(ui.queryByText(ALREADY_ON_TEAM_MESSAGE)).toBeNull();
  });

  it('explains an archived season', async () => {
    as('commissioner');
    transfer.mockRejectedValue({ code: '55000', message: 'season cur is archived or deleted' });
    const ui = await render(<TransferScreen />);

    await fireEvent.press(ui.getByLabelText('Bears'));
    await fireEvent.press(ui.getByLabelText('Transfer'));

    expect(await ui.findByText(TRANSFER_SEASON_ARCHIVED_MESSAGE)).toBeTruthy();
  });

  it('names both teams when staff have the player active on two', async () => {
    as('leagueAdmin');
    (usePlayer as jest.Mock).mockReturnValue(
      ok(details([entry(), entry({ entryId: 'e2', teamId: 'home', teamName: 'Bears' })]))
    );
    const ui = await render(<TransferScreen />);

    expect(ui.queryByLabelText('Bears')).toBeNull();
    expect(ui.queryByLabelText('Tigers')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Hawks'));
    expect(ui.getByText(/^Move Ann Ace from Tigers and Bears to Hawks for 2026 Season\?/)).toBeTruthy();
  });

  it('has nothing to transfer for a player with no active entry in the season', async () => {
    as('leagueAdmin');
    (usePlayer as jest.Mock).mockReturnValue(
      ok(details([entry({ active: false }), entry({ entryId: 'o', seasonId: 'old', seasonName: '2025' })]))
    );
    const ui = await render(<TransferScreen />);

    expect(ui.getByText('Nothing to transfer')).toBeTruthy();
    expect(ui.queryByLabelText('Transfer')).toBeNull();
  });

  it('does not offer an archived season', async () => {
    as('leagueAdmin');
    (usePlayer as jest.Mock).mockReturnValue(ok(details([entry({ archived: true, isCurrent: false })])));
    const ui = await render(<TransferScreen />);

    expect(ui.getByText('Season archived')).toBeTruthy();
    expect(ui.queryByLabelText('Bears')).toBeNull();
  });

  it('says so when there is no other team', async () => {
    as('leagueAdmin');
    (useTeams as jest.Mock).mockReturnValue(ok([TEAMS[1]]));
    const ui = await render(<TransferScreen />);

    expect(ui.getByText('There is no other team to move them to.')).toBeTruthy();
  });

  it('says so when the player is not in this league', async () => {
    as('leagueAdmin');
    (usePlayer as jest.Mock).mockReturnValue(ok(null));
    const ui = await render(<TransferScreen />);

    expect(ui.getByText('Player not found')).toBeTruthy();
  });

  it('shows a load failure as plain text', async () => {
    as('leagueAdmin');
    (useTeams as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      data: undefined,
      error: { code: '42P01', message: 'relation "teams" does not exist' },
      refetch: jest.fn(),
    });
    const ui = await render(<TransferScreen />);

    expect(ui.getByText('Could not load the teams.')).toBeTruthy();
    expect(ui.queryByText(/relation/)).toBeNull();
  });
});
