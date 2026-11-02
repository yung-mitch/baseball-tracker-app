import { useNavigation, useRouter, type Href } from 'expo-router';

/** The slice of the expo-router `router` that `goBackOr` uses. */
export type BackRouter = {
  canGoBack: () => boolean;
  back: () => void;
  replace: (href: Href) => void;
};

/**
 * Back (D-67): return to the screen the user came from. With no history (a deep link, a web
 * reload) go to the screen's logical parent instead, so Back is never a dead end.
 */
export function goBackOr(router: BackRouter, parent: Href): void {
  if (router.canGoBack()) router.back();
  // No history to return to, so the parent takes this screen's place.
  else router.replace(parent);
}

/** The logical parent of a route, used only when there is no history to go back to. */
export function parentOf(pathname: string): Href {
  const segments = pathname.split(/[?#]/)[0].split('/').filter(Boolean);
  const [first, , sub] = segments;
  if (first === 'games' && segments.length > 1) return '/games';
  if (first === 'new-game') return '/games';
  if (first === 'stats' && segments.length > 1) return '/stats';
  if (first === 'rosters' && segments.length > 1) return '/rosters';
  // Organization sub-screens go back to the Organization screen, the rest to Settings.
  if (first === 'settings' && segments[1] === 'organization' && segments.length > 2) {
    return '/settings/organization' as Href;
  }
  if (first === 'settings' && segments.length > 1) return '/settings';
  if (first === 'game' && sub) return `/game/${segments[1]}` as Href;
  return '/home';
}

type NavigatorLike = {
  getState: () => { type: string; index: number };
  getParent: () => NavigatorLike | undefined;
};

/**
 * True when a screen has a screen below it in its own stack, or in the stacks that contain that
 * one (a modal over the tabs), stopping at the first tab navigator. The router's `canGoBack()`
 * also counts tab history, so after a cold load it can send Back to another tab.
 */
export function hasStackHistory(navigation: NavigatorLike | undefined): boolean {
  for (let nav = navigation; nav; nav = nav.getParent()) {
    const state = nav.getState();
    if (state.type !== 'stack') return false;
    if (state.index > 0) return true;
  }
  return false;
}

/** For a form's Cancel and after a save: back when this screen has stack history, else to `parent`. */
export function useGoBackOr(parent: Href): () => void {
  const router = useRouter();
  const navigation = useNavigation() as unknown as NavigatorLike;
  return () => goBackOr({ ...router, canGoBack: () => hasStackHistory(navigation) }, parent);
}
