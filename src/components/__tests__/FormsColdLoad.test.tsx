import { Stack, router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';

import RostersLayout from '../../app/(tabs)/rosters/_layout';
import NewTeam from '../../app/(tabs)/rosters/new-team';
import TeamEdit from '../../app/(tabs)/rosters/team/[id]/edit';

// Forms opened by a deep link or a reload have no history: Cancel and a save must still leave.
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/permissions', () => ({
  usePermissions: () => ({ canManageLeague: true, canManageRoster: () => true, canManageTeam: () => true }),
}));
jest.mock('@/lib/roster-api', () => ({
  useCreateTeam: () => ({ mutateAsync: mockCreate, isPending: false }),
  useTeams: () => ({
    isPending: false,
    isError: false,
    refetch: jest.fn(),
    data: [{ id: 't1', name: 'Bears', shortName: 'BRS', abbreviation: 'BEA', primaryColor: '#6B4423', secondaryColor: '#F5E6CC' }],
  }),
}));
jest.mock('@/lib/team-api', () => ({
  useUpdateTeam: () => ({ mutateAsync: mockUpdate, isPending: false }),
  useSetViewerInvites: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

function stub(name: string) {
  const Screen = () => <Text>{name}</Text>;
  Screen.displayName = name;
  return Screen;
}

const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': () => <Tabs />,
  '(tabs)/home/index': stub('home'),
  '(tabs)/rosters/_layout': RostersLayout,
  '(tabs)/rosters/index': stub('rosters'),
  '(tabs)/rosters/team/[id]': stub('team'),
  '(tabs)/rosters/new-team': NewTeam,
  '(tabs)/rosters/team/[id]/edit': TeamEdit,
};

async function settle(fn: () => void) {
  await act(async () => {
    fn();
    jest.runOnlyPendingTimers();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCreate.mockResolvedValue(undefined);
  mockUpdate.mockResolvedValue(undefined);
});

describe('cold load', () => {
  it('Cancel on a new team goes to Rosters', async () => {
    const app = renderRouter(routes, { initialUrl: '/rosters/new-team' });
    await app;
    await settle(() => fireEvent.press(screen.getByRole('button', { name: 'Cancel' })));
    expect(app.getPathname()).toBe('/rosters');
  });

  it("saving a new team opens the new team's roster", async () => {
    mockCreate.mockResolvedValueOnce('t1');
    const app = renderRouter(routes, { initialUrl: '/rosters/new-team' });
    await app;
    await settle(() => fireEvent.changeText(screen.getByLabelText('Team name'), 'Hawks'));
    await settle(() => fireEvent.press(screen.getByRole('button', { name: 'Save' })));
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Hawks' }));
    expect(app.getPathname()).toBe('/rosters/team/t1');
  });

  it('saving a team edit leaves the form for the team', async () => {
    const app = renderRouter(routes, { initialUrl: '/rosters/team/t1/edit' });
    await app;
    await settle(() => fireEvent.changeText(screen.getByLabelText('Team name'), 'Bears 2'));
    await settle(() => fireEvent.press(screen.getByRole('button', { name: 'Save' })));
    expect(mockUpdate).toHaveBeenCalled();
    expect(app.getPathname()).toBe('/rosters/team/t1');
  });
});

describe('with history', () => {
  it('saving returns to where the form opened', async () => {
    const app = renderRouter(routes, { initialUrl: '/rosters' });
    await app;
    await settle(() => router.push('/rosters/team/t1' as never));
    await settle(() => router.push('/rosters/team/t1/edit' as never));
    await settle(() => fireEvent.changeText(screen.getByLabelText('Team name'), 'Bears 2'));
    await settle(() => fireEvent.press(screen.getByRole('button', { name: 'Save' })));
    expect(app.getPathname()).toBe('/rosters/team/t1');
  });
});
