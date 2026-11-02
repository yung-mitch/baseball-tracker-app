import { useNavigation, useRoute } from 'expo-router';
import { CommonActions } from 'expo-router/react-navigation';
import { useEffect, useRef } from 'react';

import { useLeague } from '@/lib/league-context';
import { tabsResetTarget } from '@/lib/league-nav';

type ResetState = Parameters<typeof CommonActions.reset>[0];

/**
 * Call from the tabs layout. Tabs keep each tab's stack, so after a league switch a screen of
 * the old league (say a team in Rosters) would still be open in another tab. When the active
 * league or the active organization changes (an organization switch lands on another league, or
 * on none), every tab goes back to its root screen and the focused tab stays focused.
 * See src/lib/league-nav.ts.
 */
export function useResetTabsOnLeagueSwitch(): void {
  // In a layout these are the parent stack's navigation and the layout's own route ("(tabs)").
  const navigation = useNavigation();
  const route = useRoute();
  const { activeLeague, activeOrganization } = useLeague();
  const scope = `${activeOrganization?.id ?? ''}/${activeLeague?.id ?? ''}`;
  const shownScope = useRef(scope);

  useEffect(() => {
    if (shownScope.current === scope) return;
    shownScope.current = scope;
    const reset = tabsResetTarget(navigation.getState(), route.key);
    if (reset) {
      navigation.dispatch({
        ...CommonActions.reset(reset.state as unknown as ResetState),
        target: reset.target,
      });
    }
  }, [scope, navigation, route.key]);
}
