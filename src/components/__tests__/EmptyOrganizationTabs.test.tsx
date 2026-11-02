import { fireEvent, render } from '@testing-library/react-native';

import GamesScreen from '@/app/(tabs)/games/index';
import HomeScreen from '@/app/(tabs)/home/index';
import RostersScreen from '@/app/(tabs)/rosters/index';
import StatsScreen from '@/app/(tabs)/stats/index';
import { EmptyOrganization, WithActiveLeague } from '@/components/EmptyOrganization';
import { useLeague } from '@/lib/league-context';
import { leagueContext, type PersonaName } from '@/test/personas';
import { Text } from 'react-native';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
// Data hooks must never run without a league: each one that did would throw on the empty supabase.
jest.mock('@/lib/roster-api', () => ({
  useTeams: () => {
    throw new Error('useTeams ran without an active league');
  },
}));

/** An organization the persona belongs to, with no league they can reach. */
function inEmptyOrganization(persona: PersonaName) {
  (useLeague as jest.Mock).mockReturnValue({
    ...leagueContext(persona),
    activeLeague: null,
    memberships: [],
    leaguesInActiveOrg: [],
  });
}

const TABS = [
  ['Home', HomeScreen],
  ['Games', GamesScreen],
  ['Rosters', RostersScreen],
  ['Stats', StatsScreen],
] as const;

beforeEach(() => jest.clearAllMocks());

describe.each(TABS)('the %s tab in an organization with no league', (_name, Screen) => {
  it('tells an owner to add the first league, instead of crashing or showing broken data', async () => {
    inEmptyOrganization('orgOwner');
    const ui = await render(<Screen />);

    expect(ui.getByText('No leagues yet')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Add your first league'));
    expect(mockPush).toHaveBeenCalledWith('/settings/organization/new-league');
  });

  it('tells an organization admin the same', async () => {
    inEmptyOrganization('orgAdmin');
    const ui = await render(<Screen />);
    expect(ui.getByLabelText('Add your first league')).toBeTruthy();
  });

  it("tells an organization viewer they don't have access to a league yet", async () => {
    inEmptyOrganization('orgViewer');
    const ui = await render(<Screen />);

    expect(ui.getByText("You don't have access to a league in this organization yet")).toBeTruthy();
    expect(ui.queryByLabelText('Add your first league')).toBeNull();
  });

  it('offers a way to Settings', async () => {
    inEmptyOrganization('orgOwner');
    const ui = await render(<Screen />);
    await fireEvent.press(ui.getByLabelText('Settings'));
    expect(mockPush).toHaveBeenCalledWith('/settings');
  });
});

describe('WithActiveLeague', () => {
  it('renders its children while a league is active', async () => {
    (useLeague as jest.Mock).mockReturnValue(leagueContext('viewer'));
    const ui = await render(
      <WithActiveLeague>
        <Text>league content</Text>
      </WithActiveLeague>
    );
    expect(ui.getByText('league content')).toBeTruthy();
    expect(ui.queryByText('No leagues yet')).toBeNull();
  });

  it('renders the empty-organization state when none is', async () => {
    inEmptyOrganization('orgOwner');
    const ui = await render(
      <WithActiveLeague>
        <Text>league content</Text>
      </WithActiveLeague>
    );
    expect(ui.queryByText('league content')).toBeNull();
    expect(ui.getByText('No leagues yet')).toBeTruthy();
  });
});

it('EmptyOrganization renders on its own', async () => {
  inEmptyOrganization('orgOwner');
  const ui = await render(<EmptyOrganization />);
  expect(ui.getByText('Sunday Org has no leagues yet.')).toBeTruthy();
});
