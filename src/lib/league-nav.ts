/**
 * Navigation reset for a league switch.
 *
 * Native tabs keep each tab's stack, so a screen pushed in one league (Rosters > a team) would
 * still be open, under the new league, after a switch in Settings. On a switch the tabs layout
 * resets the tab navigator to the same tabs, on the same tab, with every tab's stack dropped, so
 * each tab starts again at its root screen (a React Navigation `RESET` aimed at the tab
 * navigator; a nested navigator whose state is removed by a reset re-initializes).
 */

/** The parts of a React Navigation route this module reads. */
export type NavRoute = { key: string; name: string; state?: unknown; params?: unknown };
/** The parts of a React Navigation navigator state this module reads. */
export type NavState = { key: string; index: number; routes: NavRoute[] };

/**
 * The tab navigator's state with every tab back at its root: same tabs (and route keys, so the
 * tab screens are not remounted), same focused tab, and no nested state. A tab's params are
 * only nested-navigation params (`screen`, `params`) here, which would re-open the old screen,
 * so they go too.
 */
export function withTabsAtRoot<S extends NavState>(tabs: S): S {
  return {
    ...tabs,
    routes: tabs.routes.map(({ key, name }) => ({ key, name })),
  };
}

/**
 * The tab navigator state to reset to, and its key to aim the action at, given the state of the
 * navigator that holds the tabs route (`tabsRouteKey`). Null when the tabs have no state yet or
 * no tab has a nested stack open, so there is nothing to reset.
 */
export function tabsResetTarget(
  parentState: { routes: readonly NavRoute[] } | undefined,
  tabsRouteKey: string
): { target: string; state: NavState } | null {
  const tabs = parentState?.routes.find((r) => r.key === tabsRouteKey)?.state as
    | NavState
    | undefined;
  if (!tabs || !Array.isArray(tabs.routes) || typeof tabs.key !== 'string') return null;
  if (!tabs.routes.some((r) => r.state !== undefined || r.params !== undefined)) return null;
  return { target: tabs.key, state: withTabsAtRoot(tabs) };
}
