import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type React from 'react';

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
/** The options of the last `Stack.Screen` rendered: the modal's header. */
let mockScreenOptions: { headerLeft?: () => React.ReactElement } | undefined;

jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: typeof mockScreenOptions }) => {
      mockScreenOptions = options;
      return null;
    },
  },
  useLocalSearchParams: () => mockParams,
  // A form opened from another screen: its stack has history, so Back goes back.
  useNavigation: () => ({ getState: () => ({ type: 'stack', index: 1 }), getParent: () => undefined }),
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
  mockScreenOptions = undefined;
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
          "Move Ann Ace from Tigers to Bears for 2026 Season? They leave Tigers' active roster now. Games already started are not changed."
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

  it('ignores a second press while the first transfer is still going', async () => {
    as('leagueAdmin');
    let finish!: (id: string) => void;
    transfer.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)));
    const ui = await render(<TransferScreen />);

    await fireEvent.press(ui.getByLabelText('Bears'));
    await fireEvent.press(ui.getByLabelText('Transfer'));
    await fireEvent.press(ui.getByLabelText('Transfer'));
    expect(transfer).toHaveBeenCalledTimes(1);

    finish('new-entry');
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(transfer).toHaveBeenCalledTimes(1);
  });

  it('keeps the question it asked while the refreshed player arrives, until the sheet closes', async () => {
    as('leagueAdmin');
    const ui = await render(<TransferScreen />);
    let during: boolean | null = null;
    transfer.mockImplementation(async () => {
      // The transfer succeeded and the player was refetched: Bears is now the player's team.
      (usePlayer as jest.Mock).mockReturnValue(
        ok(details([entry({ teamId: 'home', teamName: 'Bears' })]))
      );
      await ui.rerender(<TransferScreen />);
      during = ui.queryByText(/^Move Ann Ace from Tigers to Bears for 2026 Season\?/) !== null;
      return 'new-entry';
    });

    await fireEvent.press(ui.getByLabelText('Bears'));
    await fireEvent.press(ui.getByLabelText('Transfer'));

    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(during).toBe(true);
  });

  it('disables Cancel while the transfer is going, so the sheet closes once', async () => {
    as('leagueAdmin');
    let finish!: (id: string) => void;
    transfer.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)));
    const ui = await render(<TransferScreen />);
    // The header button is drawn by the router; read what the screen asked it to be.
    const cancel = () => mockScreenOptions!.headerLeft!().props as { disabled?: boolean; onPress: () => void };
    expect(cancel().disabled).toBe(false);

    await fireEvent.press(ui.getByLabelText('Bears'));
    await fireEvent.press(ui.getByLabelText('Transfer'));
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(cancel().disabled).toBe(true);

    finish('new-entry');
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  });

  it('enables Cancel again, and shows the live data, after a failed transfer', async () => {
    as('leagueAdmin');
    const ui = await render(<TransferScreen />);
    transfer.mockImplementation(async () => {
      // While the call was out the player was moved to Bears elsewhere; the call is then refused.
      (usePlayer as jest.Mock).mockReturnValue(
        ok(details([entry({ teamId: 'home', teamName: 'Bears' })]))
      );
      await ui.rerender(<TransferScreen />);
      throw { code: '22023', message: 'team away is deleted' };
    });

    await fireEvent.press(ui.getByLabelText('Hawks'));
    await fireEvent.press(ui.getByLabelText('Transfer'));
    await ui.findByText('That team has been deleted. Pick another team.');

    // Redrawn from the live player: now on Bears, so Bears is not offered and Tigers is.
    expect(ui.getByText('Bears · 2026 Season')).toBeTruthy();
    expect(ui.queryByLabelText('Bears')).toBeNull();
    expect(ui.getByLabelText('Tigers')).toBeTruthy();
    expect((mockScreenOptions!.headerLeft!().props as { disabled?: boolean }).disabled).toBe(false);
    expect(mockBack).not.toHaveBeenCalled();
  });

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

  it('reports a route without a player or season', async () => {
    as('leagueAdmin');
    mockParams = {};
    const ui = await render(<TransferScreen />);

    expect(ui.getByText('Nothing to transfer')).toBeTruthy();
    expect(ui.getByText('Open a player and choose Transfer.')).toBeTruthy();
    expect(transfer).not.toHaveBeenCalled();
  });

  it('reports a route with a player but no season', async () => {
    as('leagueAdmin');
    mockParams = { playerId: 'p1' };
    const ui = await render(<TransferScreen />);

    expect(ui.getByText('Nothing to transfer')).toBeTruthy();
    expect(ui.getByText('Open a player and choose Transfer.')).toBeTruthy();
    expect(ui.queryByLabelText('Transfer')).toBeNull();
    expect(transfer).not.toHaveBeenCalled();
  });

  describe('Cancel in the modal header', () => {
    const states: [string, (persona?: PersonaName) => void][] = [
      ['loading', () => (usePlayer as jest.Mock).mockReturnValue({ ...ok(undefined), isPending: true })],
      [
        'a player load error',
        () =>
          (usePlayer as jest.Mock).mockReturnValue({
            ...ok(undefined),
            isError: true,
            error: { code: '42P01', message: 'x' },
          }),
      ],
      [
        'a teams load error',
        () =>
          (useTeams as jest.Mock).mockReturnValue({
            ...ok(undefined),
            isError: true,
            error: { code: '42P01', message: 'x' },
          }),
      ],
      ['a missing player', () => (usePlayer as jest.Mock).mockReturnValue(ok(null))],
      [
        'nothing to transfer',
        () => (usePlayer as jest.Mock).mockReturnValue(ok(details([entry({ active: false })]))),
      ],
      [
        'an archived season',
        () =>
          (usePlayer as jest.Mock).mockReturnValue(ok(details([entry({ archived: true, isCurrent: false })]))),
      ],
      ['a missing route param', () => (mockParams = {})],
      ['the form', () => undefined],
    ];

    it.each(states)('is shown while %s', async (_name, arrange) => {
      as('leagueAdmin');
      arrange();
      await render(<TransferScreen />);

      expect(mockScreenOptions?.headerLeft).toBeDefined();
    });

    it('is shown on the no-access notice, and goes back', async () => {
      as('viewer');
      const ui = await render(<TransferScreen />);

      expect(mockScreenOptions?.headerLeft).toBeDefined();
      const cancel = await render(mockScreenOptions!.headerLeft!());
      await fireEvent.press(cancel.getByLabelText('Cancel'));
      expect(mockBack).toHaveBeenCalled();
      expect(ui.getByText("You can't transfer players")).toBeTruthy();
    });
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
