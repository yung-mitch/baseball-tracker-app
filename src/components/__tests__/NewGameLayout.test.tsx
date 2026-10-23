import { fireEvent, render } from '@testing-library/react-native';

import NewGameLayout from '@/app/new-game/_layout';
import { useLeague } from '@/lib/league-context';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;

jest.mock('expo-router', () => {
  return {
    Stack: Object.assign(
      // The navigator stands in for the flow's steps.
      () => {
        const { Text: T } = jest.requireActual('react-native');
        return <T>New game steps</T>;
      },
      { Screen: () => null }
    ),
    useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => mockCanGoBack }),
  };
});
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const as = (persona: PersonaName) =>
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true;
});

describe('New game flow gate', () => {
  it.each(['viewer', 'awayTeamAdmin', 'homeTeamAdmin', 'awayManager'] as const)(
    'blocks a %s from the whole flow',
    async (persona) => {
      as(persona);
      const { getByText, queryByText } = await render(<NewGameLayout />);

      expect(getByText("You can't start games")).toBeTruthy();
      expect(queryByText('New game steps')).toBeNull();
      await fireEvent.press(getByText('Go back'));
      expect(mockBack).toHaveBeenCalledTimes(1);
    }
  );

  it('goes to the Games tab when there is nothing to go back to', async () => {
    as('viewer');
    mockCanGoBack = false;
    const { getByText } = await render(<NewGameLayout />);

    await fireEvent.press(getByText('Go back'));
    expect(mockReplace).toHaveBeenCalledWith('/games');
  });

  it.each(['commissioner', 'leagueAdmin'] as const)('lets a %s into the flow', async (persona) => {
    as(persona);
    const { getByText, queryByText } = await render(<NewGameLayout />);

    expect(getByText('New game steps')).toBeTruthy();
    expect(queryByText("You can't start games")).toBeNull();
  });

  it('blocks everyone while there is no active league yet', async () => {
    (useLeague as jest.Mock).mockReturnValue({
      ...leagueContext('commissioner'),
      activeLeague: null,
      memberships: [],
    });
    const { getByText } = await render(<NewGameLayout />);

    expect(getByText("You can't start games")).toBeTruthy();
  });
});
