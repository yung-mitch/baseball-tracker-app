import { focusManager, QueryObserver } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import { AppState, Text, type AppStateStatus } from 'react-native';

import { AppQueryClientProvider, onAppStateChange, queryClient } from '@/lib/query-client';

afterEach(() => {
  jest.restoreAllMocks();
  // Back to React Query's own focus detection.
  focusManager.setFocused(undefined);
  queryClient.clear();
});

describe('onAppStateChange', () => {
  it('marks the app focused only while it is active', () => {
    onAppStateChange('background');
    expect(focusManager.isFocused()).toBe(false);
    onAppStateChange('inactive');
    expect(focusManager.isFocused()).toBe(false);
    onAppStateChange('active');
    expect(focusManager.isFocused()).toBe(true);
  });
});

describe('AppQueryClientProvider', () => {
  it('feeds AppState changes to the focus manager and unsubscribes on unmount', async () => {
    const remove = jest.fn();
    let listener: ((status: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
      expect(type).toBe('change');
      listener = handler as (status: AppStateStatus) => void;
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });

    const ui = await render(
      <AppQueryClientProvider>
        <Text>child</Text>
      </AppQueryClientProvider>
    );
    expect(ui.getByText('child')).toBeTruthy();
    expect(listener).toBeDefined();

    listener?.('background');
    expect(focusManager.isFocused()).toBe(false);
    listener?.('active');
    expect(focusManager.isFocused()).toBe(true);

    await ui.unmount();
    expect(remove).toHaveBeenCalled();
  });

  it('refetches a stale query when the app returns to the foreground', async () => {
    // The provider mounts the client, which subscribes it to the focus manager.
    queryClient.mount();
    const queryFn = jest.fn().mockResolvedValue('v');
    const observer = new QueryObserver(queryClient, { queryKey: ['focus-test'], queryFn, staleTime: 0 });
    const unsubscribe = observer.subscribe(() => {});
    await new Promise((r) => setTimeout(r, 0));
    expect(queryFn).toHaveBeenCalledTimes(1);

    onAppStateChange('background');
    onAppStateChange('active');
    await new Promise((r) => setTimeout(r, 0));
    expect(queryFn).toHaveBeenCalledTimes(2);
    unsubscribe();
    queryClient.unmount();
  });
});
