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

/** The slice of a game screen's stack navigator that `goToOverview` uses. */
export type GameStackLike = {
  getState: () => { index: number; routes: readonly { name: string }[] };
  reset: (state: { index: number; routes: { name: string; params: { id: string } }[] }) => void;
};

/** The overview's route name in the game stack (`src/app/game/[id]/index.tsx`). */
const OVERVIEW_ROUTE = 'index';

/**
 * From a scoring screen of the game stack back to the game's overview (D-113). The overview below
 * this screen is popped to, so the copy already on screen (with its data) is the one shown. With
 * no overview below (a deep link, a web reload) the game's stack is reset to the overview alone.
 * It never asks the router whether it can go back: that counts tab history, and would send the
 * scorer out of the game to a tab.
 */
export function goToOverview(
  router: { dismissTo: (href: Href) => void },
  navigation: GameStackLike,
  gameId: string
): void {
  const { index, routes } = navigation.getState();
  if (routes.slice(0, index).some((route) => route.name === OVERVIEW_ROUTE)) {
    router.dismissTo(`/game/${gameId}` as Href);
  } else {
    navigation.reset({ index: 0, routes: [{ name: OVERVIEW_ROUTE, params: { id: gameId } }] });
  }
}

/** `goToOverview` for a screen of the game stack. */
export function useGoToOverview(gameId: string): () => void {
  const router = useRouter();
  const navigation = useNavigation() as unknown as GameStackLike;
  return () => goToOverview(router, navigation, gameId);
}

/**
 * From the in-play screen back to the pitch screen beneath it: popped to when it is below, else
 * (a deep link straight to in-play) the in-play screen is replaced by the pitch screen.
 */
export function goToPitch(
  router: { dismissTo: (href: Href) => void; replace: (href: Href) => void },
  navigation: Pick<GameStackLike, 'getState'>,
  gameId: string
): void {
  const { index, routes } = navigation.getState();
  const href = `/game/${gameId}/pitch` as Href;
  if (routes.slice(0, index).some((route) => route.name === 'pitch')) router.dismissTo(href);
  else router.replace(href);
}

/** `goToPitch` for a screen of the game stack. */
export function useGoToPitch(gameId: string): () => void {
  const router = useRouter();
  const navigation = useNavigation() as unknown as GameStackLike;
  return () => goToPitch(router, navigation, gameId);
}
