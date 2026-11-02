import { router, Stack } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';

import Layout0 from '../../app/(tabs)/home/_layout';
import Layout1 from '../../app/(tabs)/stats/_layout';
import Layout2 from '../../app/game/[id]/_layout';
import Layout3 from '../../app/(tabs)/rosters/_layout';
import Layout4 from '../../app/(tabs)/settings/_layout';
import Layout5 from '../../app/league/_layout';

// The Home and Stats headers hold the league switcher, which reads the league context.
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({
  useLeague: () => jest.requireActual('@/test/personas').leagueContext('viewer'),
}));

// The app's real stack layouts with stand-in screens: back behaviour comes from the layouts and
// the router, not from the data a screen shows.
function stub(name: string) {
  const Screen = () => <Text>{name}</Text>;
  Screen.displayName = name;
  return Screen;
}

const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': () => <Tabs />,
  '(tabs)/home/_layout': Layout0,
  '(tabs)/home/index': stub('home'),
  '(tabs)/stats/_layout': Layout1,
  '(tabs)/stats/index': stub('stats'),
  '(tabs)/stats/team/[id]': stub('stats-team'),
  '(tabs)/stats/player/[id]': stub('stats-player'),
  '(tabs)/stats/pitchers': stub('stats-pitchers'),
  'game/[id]/_layout': Layout2,
  'game/[id]/index': stub('game'),
  'game/[id]/box-score': stub('box-score'),
};

const allRoutes = {
  ...routes,
  '(tabs)/rosters/_layout': Layout3,
  '(tabs)/rosters/index': stub('rosters'),
  '(tabs)/rosters/team/[id]': stub('roster-team'),
  '(tabs)/rosters/team/[id]/edit': stub('roster-team-edit'),
  '(tabs)/rosters/team/[id]/staff': stub('roster-team-staff'),
  '(tabs)/rosters/players': stub('roster-players'),
  '(tabs)/rosters/player/[id]': stub('roster-player'),
  '(tabs)/settings/_layout': Layout4,
  '(tabs)/settings/index': stub('settings'),
  '(tabs)/settings/league': stub('settings-league'),
  '(tabs)/settings/seasons': stub('settings-seasons'),
  '(tabs)/settings/rules': stub('settings-rules'),
  '(tabs)/settings/members': stub('settings-members'),
  '(tabs)/settings/invites': stub('settings-invites'),
  '(tabs)/settings/organization/index': stub('settings-organization'),
  '(tabs)/settings/organization/members': stub('settings-organization-members'),
  '(tabs)/settings/organization/invites': stub('settings-organization-invites'),
  '(tabs)/settings/organization/billing': stub('settings-organization-billing'),
  '(tabs)/settings/organization/new-league': stub('settings-organization-new-league'),
  '(tabs)/settings/organization/create': stub('settings-organization-create'),
  'game/[id]/pitch': stub('pitch'),
  'game/[id]/lineup': stub('lineup'),
  'game/[id]/substitutions': stub('substitutions'),
  'league/_layout': Layout5,
  'league/join': stub('league-join'),
};

async function settle(fn: () => void) {
  await act(async () => {
    fn();
    jest.runOnlyPendingTimers();
  });
}
const go = (path: string) => settle(() => router.push(path as never));
const back = () => settle(() => router.back());

describe('back returns to the opener', () => {
  it('Stats -> team -> player -> Back lands on the team, then on Stats', async () => {
    const app = renderRouter(routes, { initialUrl: '/stats' });
    await app;
    await go('/stats/team/t1');
    await go('/stats/player/p1');
    expect(app.getPathname()).toBe('/stats/player/p1');
    await back();
    expect(app.getPathname()).toBe('/stats/team/t1');
    await back();
    expect(app.getPathname()).toBe('/stats');
  });

  it('Stats -> player -> Back lands on Stats', async () => {
    const app = renderRouter(routes, { initialUrl: '/stats' });
    await app;
    await go('/stats/player/p1');
    await back();
    expect(app.getPathname()).toBe('/stats');
  });

  it('Home -> game -> Back lands on Home', async () => {
    const app = renderRouter(routes, { initialUrl: '/home' });
    await app;
    await go('/game/g1');
    expect(app.getPathname()).toBe('/game/g1');
    await settle(() => fireEvent.press(screen.getByRole('button', { name: 'Back' })));
    expect(app.getPathname()).toBe('/home');
  });
});

describe('a deep link has a Back control that goes to the logical parent', () => {
  it.each([
    ['/stats/player/p1', '/stats'],
    ['/stats/team/t1', '/stats'],
    ['/stats/pitchers', '/stats'],
    ['/rosters/team/t1', '/rosters'],
    ['/rosters/player/p1', '/rosters'],
    ['/settings/members', '/settings'],
    ['/settings/organization', '/settings'],
    ['/settings/organization/members', '/settings/organization'],
    ['/settings/organization/invites', '/settings/organization'],
    ['/settings/organization/billing', '/settings/organization'],
    ['/settings/organization/new-league', '/settings/organization'],
    ['/settings/organization/create', '/settings/organization'],
    ['/game/g1/box-score', '/game/g1'],
    ['/game/g1', '/home'],
  ])('%s -> %s', async (url, parent) => {
    const app = renderRouter(allRoutes, { initialUrl: url });
    await app;
    expect(app.getPathname()).toBe(url);
    const back = screen.getByRole('button', { name: 'Back' });
    await settle(() => fireEvent.press(back));
    expect(app.getPathname()).toBe(parent);
  });
});

describe('every non-root stack screen shows a back control', () => {
  it.each([
    ['/stats/team/t1', 'stats-team'],
    ['/stats/player/p1', 'stats-player'],
    ['/stats/pitchers', 'stats-pitchers'],
    ['/rosters/team/t1', 'roster-team'],
    ['/rosters/team/t1/edit', 'roster-team-edit'],
    ['/rosters/team/t1/staff', 'roster-team-staff'],
    ['/rosters/players', 'roster-players'],
    ['/rosters/player/p1', 'roster-player'],
    ['/settings/league', 'settings-league'],
    ['/settings/seasons', 'settings-seasons'],
    ['/settings/rules', 'settings-rules'],
    ['/settings/members', 'settings-members'],
    ['/settings/invites', 'settings-invites'],
    ['/settings/organization', 'settings-organization'],
    ['/settings/organization/members', 'settings-organization-members'],
    ['/settings/organization/invites', 'settings-organization-invites'],
    ['/settings/organization/billing', 'settings-organization-billing'],
    ['/settings/organization/new-league', 'settings-organization-new-league'],
    ['/settings/organization/create', 'settings-organization-create'],
    ['/game/g1', 'game'],
    ['/game/g1/box-score', 'box-score'],
    ['/game/g1/pitch', 'pitch'],
    ['/game/g1/lineup', 'lineup'],
    ['/game/g1/substitutions', 'substitutions'],
    ['/league/join', 'league-join'],
  ])('%s', async (url, label) => {
    await renderRouter(allRoutes, { initialUrl: url });
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  });
});
