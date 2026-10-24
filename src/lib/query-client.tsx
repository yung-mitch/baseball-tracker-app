import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, type PropsWithChildren } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';

/**
 * The app's one query cache. It is a module singleton (not created inside the provider) so
 * the auth provider, which sits above the QueryClientProvider, can clear it on sign-out.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000 },
  },
});

/**
 * Tells React Query when the app comes to the foreground, so stale queries (the memberships
 * above all, which every permission is computed from) refetch on return, as they do on web
 * when the window regains focus. Web keeps React Query's own window-focus listener.
 * https://tanstack.com/query/v5/docs/framework/react/react-native#refetch-on-app-focus
 */
export function onAppStateChange(status: AppStateStatus): void {
  if (Platform.OS !== 'web') focusManager.setFocused(status === 'active');
}

export function AppQueryClientProvider({ children }: PropsWithChildren) {
  useEffect(() => {
    // Effects never run during the static web render, and web needs no AppState wiring.
    if (Platform.OS === 'web') return;
    const subscription = AppState.addEventListener('change', onAppStateChange);
    return () => subscription.remove();
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
