import type { Href } from 'expo-router';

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
  if (first === 'stats' && segments.length > 1) return '/stats';
  if (first === 'rosters' && segments.length > 1) return '/rosters';
  if (first === 'settings' && segments.length > 1) return '/settings';
  if (first === 'game' && sub) return `/game/${segments[1]}` as Href;
  return '/home';
}
