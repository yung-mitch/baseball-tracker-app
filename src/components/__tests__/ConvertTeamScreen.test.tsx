import { fireEvent, render } from '@testing-library/react-native';

import ConvertTeamScreen from '@/app/(tabs)/rosters/team/[id]/convert';
import { confirmAction } from '@/lib/confirm';
import { usePermissions } from '@/lib/permissions';
import { useLeaguePlayers, useTeams } from '@/lib/roster-api';
import { useConvertNameOnlyTeam, useNameOnlyPlaceholders } from '@/lib/team-api';
import { choose } from '@/test/select-field';

const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'walkup' }),
  useRouter: () => ({ push: jest.fn(), back: mockBack, replace: jest.fn(), canGoBack: () => true }),
  useNavigation: () => ({ getState: () => ({ type: 'stack', index: 1 }), getParent: () => undefined }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/confirm', () => ({ confirmAction: jest.fn() }));
jest.mock('@/lib/permissions', () => ({ usePermissions: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn(), useLeaguePlayers: jest.fn() }));
jest.mock('@/lib/team-api', () => ({ useConvertNameOnlyTeam: jest.fn(), useNameOnlyPlaceholders: jest.fn() }));

const ok = (data: unknown) => ({ isPending: false, isError: false, data, error: null, refetch: jest.fn() });
const team = (kind: string) => ({
  id: 'walkup', name: 'Walk-ups', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null, kind,
});
const mutate = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  (usePermissions as jest.Mock).mockReturnValue({ isOwner: true });
  (useTeams as jest.Mock).mockReturnValue(ok([team('name_only')]));
  (useLeaguePlayers as jest.Mock).mockReturnValue(
    ok([
      { id: 'ann', firstName: 'Ann', lastName: 'Lee' },
      { id: 'bo', firstName: 'Bo', lastName: 'Fox' },
    ])
  );
  (useNameOnlyPlaceholders as jest.Mock).mockReturnValue(
    ok([
      { playerId: 'b1', slot: 1, games: 2 },
      { playerId: 'p0', slot: 0, games: 1 },
    ])
  );
  (useConvertNameOnlyTeam as jest.Mock).mockReturnValue({ mutate, isPending: false });
  (confirmAction as jest.Mock).mockImplementation((_o: unknown, onConfirm: () => void) => onConfirm());
});

it('credits each placeholder to a picked or new player and converts after confirming', async () => {
  const ui = await render(<ConvertTeamScreen />);
  expect(ui.getByText('Batter 1 · 2 games')).toBeTruthy();
  expect(ui.getByText('Pitcher · 1 game')).toBeTruthy();
  expect(ui.getByLabelText('Batter 1 is: Leave as Batter 1')).toBeTruthy();

  expect(ui.getByText('0 of 2 assigned')).toBeTruthy();
  await choose(ui, 'Batter 1 is', 'Bo Fox');
  // A picked player folds the row to one line (D-157).
  expect(ui.getByLabelText('Batter 1 is Bo Fox, 2 games')).toBeTruthy();
  expect(ui.queryByLabelText('Batter 1 is: Bo Fox')).toBeNull();
  expect(ui.getByText('1 of 2 assigned')).toBeTruthy();
  await fireEvent.press(ui.getByLabelText('Change Batter 1'));
  expect(ui.getByLabelText('Batter 1 is: Bo Fox')).toBeTruthy();
  await choose(ui, 'Pitcher is', 'A new player…');
  await fireEvent.changeText(ui.getByLabelText('Pitcher first name'), 'Cy');
  await fireEvent.press(ui.getByLabelText('Convert to full roster'));

  expect(confirmAction).toHaveBeenCalledWith(expect.objectContaining({ title: 'Convert Walk-ups' }), expect.any(Function));
  expect(mutate).toHaveBeenCalledWith(
    {
      teamId: 'walkup',
      mappings: [
        { placeholder_id: 'b1', player_id: 'bo' },
        { placeholder_id: 'p0', first_name: 'Cy', last_name: '' },
      ],
    },
    expect.anything()
  );
});

it('stops a new player with no name before asking', async () => {
  const ui = await render(<ConvertTeamScreen />);
  await choose(ui, 'Batter 1 is', 'A new player…');
  await fireEvent.press(ui.getByLabelText('Convert to full roster'));
  expect(ui.getByText('Give each new player a first or last name.')).toBeTruthy();
  expect(confirmAction).not.toHaveBeenCalled();
});

it('shows a refusal as a sentence', async () => {
  mutate.mockImplementation((_v: unknown, opts: { onError: (e: unknown) => void }) =>
    opts.onError({ code: '55000', message: 'raw server text' })
  );
  const ui = await render(<ConvertTeamScreen />);
  await fireEvent.press(ui.getByLabelText('Convert to full roster'));
  expect(ui.getByText(/scheduled, under way or suspended/)).toBeTruthy();
  expect(ui.queryByText(/raw server text/)).toBeNull();
});

it('is for owners only', async () => {
  (usePermissions as jest.Mock).mockReturnValue({ isOwner: false });
  const ui = await render(<ConvertTeamScreen />);
  expect(ui.getByText("You can't convert this team")).toBeTruthy();
});
