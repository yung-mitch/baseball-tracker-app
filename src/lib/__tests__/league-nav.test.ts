import { tabsResetTarget, withTabsAtRoot } from '@/lib/league-nav';

const TABS = {
  key: 'tabs-key',
  index: 3,
  type: 'tab',
  stale: false as const,
  routeNames: ['games', 'rosters', 'stats', 'settings'],
  routes: [
    { key: 'games-1', name: 'games', state: { key: 's1', index: 0, routes: [] } },
    {
      key: 'rosters-1',
      name: 'rosters',
      params: { screen: 'team/[id]', params: { id: 't-old' } },
      state: { key: 's2', index: 1, routes: [{ key: 'i', name: 'index' }, { key: 't', name: 'team/[id]' }] },
    },
    { key: 'stats-1', name: 'stats' },
    { key: 'settings-1', name: 'settings', state: { key: 's4', index: 0, routes: [] } },
  ],
};

const ROOT = {
  routes: [
    { key: 'index-1', name: 'index' },
    { key: 'tabs-route', name: '(tabs)', state: TABS },
  ],
};

describe('withTabsAtRoot', () => {
  it('keeps the tabs, their keys and the focused tab, and drops nested stacks and params', () => {
    const next = withTabsAtRoot(TABS);
    expect(next.index).toBe(3);
    expect(next.key).toBe('tabs-key');
    expect(next.routeNames).toEqual(TABS.routeNames);
    expect(next.routes).toEqual([
      { key: 'games-1', name: 'games' },
      { key: 'rosters-1', name: 'rosters' },
      { key: 'stats-1', name: 'stats' },
      { key: 'settings-1', name: 'settings' },
    ]);
  });
});

describe('tabsResetTarget', () => {
  it('aims the reset at the tab navigator held by the given route', () => {
    const reset = tabsResetTarget(ROOT, 'tabs-route');
    expect(reset?.target).toBe('tabs-key');
    expect(reset?.state.routes.every((r) => r.state === undefined && r.params === undefined)).toBe(true);
  });

  it('is null when the tabs have no state yet', () => {
    expect(tabsResetTarget({ routes: [{ key: 'tabs-route', name: '(tabs)' }] }, 'tabs-route')).toBeNull();
    expect(tabsResetTarget(undefined, 'tabs-route')).toBeNull();
  });

  it('is null for an unknown route', () => {
    expect(tabsResetTarget(ROOT, 'nope')).toBeNull();
  });

  it('is null when no tab has anything nested to drop', () => {
    const bare = { ...TABS, routes: TABS.routes.map(({ key, name }) => ({ key, name })) };
    expect(tabsResetTarget({ routes: [{ key: 'tabs-route', name: '(tabs)', state: bare }] }, 'tabs-route')).toBeNull();
  });
});
