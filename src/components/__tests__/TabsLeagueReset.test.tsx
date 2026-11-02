import { router, Stack } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { useResetTabsOnLeagueSwitch } from '@/hooks/use-reset-tabs-on-league-switch';

// A tiny external store stands in for the league context, so a switch re-renders the layout.
let mockLeagueId: string | null = 'A';
let mockOrgId = 'O1';
const mockListeners = new Set<() => void>();
jest.mock('@/lib/league-context', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  const subscribe = (listener: () => void) => {
    mockListeners.add(listener);
    return () => mockListeners.delete(listener);
  };
  return {
    useLeague: () => {
      const leagueId = useSyncExternalStore(subscribe, () => mockLeagueId);
      const orgId = useSyncExternalStore(subscribe, () => mockOrgId);
      return { activeLeague: leagueId ? { id: leagueId } : null, activeOrganization: { id: orgId } };
    },
  };
});

// testRouter asserts through an API this RNTL version does not have, so drive the router directly.
// renderRouter turns on fake timers; navigation settles once they run.
async function settle(fn: () => void) {
  await act(async () => {
    fn();
    jest.runOnlyPendingTimers();
  });
}

const go = (path: string) => settle(() => router.navigate(path as never));
const back = () => settle(() => router.back());
const switchLeague = (id: string) =>
  settle(() => {
    mockLeagueId = id;
    mockListeners.forEach((listener) => listener());
  });
/** An organization switch: another organization, landing on a league of it or on none. */
const switchOrganization = (orgId: string, leagueId: string | null) =>
  settle(() => {
    mockOrgId = orgId;
    mockLeagueId = leagueId;
    mockListeners.forEach((listener) => listener());
  });

/** The app's shape: a root stack holding tabs, each tab with its own stack. */
function TabsLayout() {
  useResetTabsOnLeagueSwitch();
  return <Tabs />;
}

const routes = {
  _layout: () => <Stack />,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/rosters/_layout': () => <Stack />,
  '(tabs)/rosters/index': () => <Text>rosters-home</Text>,
  '(tabs)/rosters/team/[id]': () => <Text>team-screen</Text>,
  // A team's edit and staff screens sit beside team/[id].tsx, with no layout of their own.
  '(tabs)/rosters/team/[id]/edit': () => <Text>team-edit</Text>,
  '(tabs)/rosters/team/[id]/staff': () => <Text>team-staff</Text>,
  '(tabs)/settings/_layout': () => <Stack />,
  '(tabs)/settings/index': () => <Text>settings-home</Text>,
  '(tabs)/settings/members': () => <Text>settings-members</Text>,
};

beforeEach(() => {
  mockLeagueId = 'A';
  mockOrgId = 'O1';
  mockListeners.clear();
});

it('sends every tab back to its root screen on a league switch, staying on the same tab', async () => {
  const app = renderRouter(routes, { initialUrl: '/rosters/team/t1' });
  await app;
  expect(screen.getByText('team-screen')).toBeTruthy();

  // Open Settings (Rosters keeps the team screen on its stack) and switch league there.
  await go('/settings');
  await switchLeague('B');
  expect(app.getPathname()).toBe('/settings');

  // Back to the Rosters tab: its stack is at the root again.
  await back();
  expect(app.getPathname()).toBe('/rosters');
  expect(screen.getByText('rosters-home')).toBeTruthy();
  expect(screen.queryByText('team-screen')).toBeNull();
});

it('keeps each tab stack while the league stays the same', async () => {
  const app = renderRouter(routes, { initialUrl: '/rosters/team/t1' });
  await app;

  await go('/settings');
  await switchLeague('A');
  await back();

  expect(app.getPathname()).toBe('/rosters/team/t1');
});

it("opens a team's edit and staff screens beside the team screen, and a league switch clears them", async () => {
  const app = renderRouter(routes, { initialUrl: '/rosters/team/t1' });
  await app;

  await go('/rosters/team/t1/edit');
  expect(app.getPathname()).toBe('/rosters/team/t1/edit');
  expect(screen.getByText('team-edit')).toBeTruthy();
  await back();
  expect(app.getPathname()).toBe('/rosters/team/t1');
  expect(screen.getByText('team-screen')).toBeTruthy();

  await go('/rosters/team/t1/staff');
  expect(screen.getByText('team-staff')).toBeTruthy();
  await go('/settings');
  await switchLeague('B');
  await back();

  expect(app.getPathname()).toBe('/rosters');
  expect(screen.queryByText('team-staff')).toBeNull();
});

it('lands on the Settings root when the active league is left from a Settings screen', async () => {
  const app = renderRouter(routes, { initialUrl: '/settings' });
  await app;
  await go('/settings/members');
  expect(screen.getByText('settings-members')).toBeTruthy();

  // Leaving (or being removed from) league A makes B the active one.
  await switchLeague('B');

  expect(app.getPathname()).toBe('/settings');
  expect(screen.getByText('settings-home')).toBeTruthy();
  expect(screen.queryByText('settings-members')).toBeNull();
});

it('sends every tab back to its root screen on an organization switch', async () => {
  const app = renderRouter(routes, { initialUrl: '/rosters/team/t1' });
  await app;

  await go('/settings');
  await switchOrganization('O2', 'C');
  await back();

  expect(app.getPathname()).toBe('/rosters');
  expect(screen.queryByText('team-screen')).toBeNull();
});

it('resets on a switch to an organization with no league, and between two empty ones', async () => {
  const app = renderRouter(routes, { initialUrl: '/rosters/team/t1' });
  await app;

  await go('/settings');
  await switchOrganization('O2', null);
  await go('/settings/members');
  await switchOrganization('O3', null);

  expect(app.getPathname()).toBe('/settings');
  expect(screen.queryByText('settings-members')).toBeNull();
});
