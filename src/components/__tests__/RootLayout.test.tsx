import { render } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';

import RootLayout from '@/app/_layout';
import { useSession } from '@/lib/auth';
import { useLeague } from '@/lib/league-context';

const mockHide = jest.fn();

// Renders the names of the screens whose Stack.Protected guard is open.
jest.mock('expo-router', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  function Stack({ children }: PropsWithChildren) {
    return <>{children}</>;
  }
  function Protected({ guard, children }: PropsWithChildren<{ guard: boolean }>) {
    return guard ? <>{children}</> : null;
  }
  function Screen({ name }: { name: string }) {
    return <RNText>{`screen:${name}`}</RNText>;
  }
  Stack.Protected = Protected;
  Stack.Screen = Screen;
  return {
    Stack,
    ThemeProvider: ({ children }: PropsWithChildren) => <>{children}</>,
    DarkTheme: {},
    DefaultTheme: {},
  };
});
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(),
  hide: () => mockHide(),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({
  AuthProvider: ({ children }: PropsWithChildren) => <>{children}</>,
  useSession: jest.fn(),
}));
jest.mock('@/lib/league-context', () => ({
  LeagueProvider: ({ children }: PropsWithChildren) => <>{children}</>,
  useLeague: jest.fn(),
}));
jest.mock('@/lib/query-client', () => ({
  AppQueryClientProvider: ({ children }: PropsWithChildren) => <>{children}</>,
}));
jest.mock('@/components/league/MembershipsError', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  return { MembershipsError: () => <RNText>memberships-error</RNText> };
});

const league = { id: 'L1', name: 'League', role: 'viewer', teams: [] };
const signedIn = { session: { user: { id: 'u1' } }, loading: false };

function setState(
  session: { session: unknown; loading: boolean; passwordRecovery?: unknown },
  leagueState: {
    activeLeague?: unknown;
    activeOrganization?: unknown;
    loading?: boolean;
    error?: Error | null;
  }
) {
  (useSession as jest.Mock).mockReturnValue({ passwordRecovery: null, ...session });
  (useLeague as jest.Mock).mockReturnValue({
    activeLeague: null,
    loading: false,
    error: null,
    ...leagueState,
  });
}

function texts(ui: Awaited<ReturnType<typeof render>>) {
  return ui.queryAllByText(/^(screen:|memberships-error)/).map((n) => n.props.children);
}

beforeEach(() => jest.clearAllMocks());

describe('root layout gate', () => {
  it('renders nothing and keeps the splash while the session is loading', async () => {
    setState({ session: null, loading: true }, {});
    const ui = await render(<RootLayout />);
    expect(texts(ui)).toEqual([]);
    expect(mockHide).not.toHaveBeenCalled();
  });

  it('renders nothing and keeps the splash while memberships load', async () => {
    setState(signedIn, { loading: true });
    const ui = await render(<RootLayout />);
    expect(texts(ui)).toEqual([]);
    expect(mockHide).not.toHaveBeenCalled();
  });

  it('signed out: only the auth screens', async () => {
    setState({ session: null, loading: false }, {});
    const ui = await render(<RootLayout />);
    expect(texts(ui)).toEqual([
      'screen:(auth)/sign-in',
      'screen:(auth)/sign-up',
      'screen:(auth)/forgot-password',
    ]);
    expect(mockHide).toHaveBeenCalled();
  });

  it('signed in with no league: onboarding only, never the tabs', async () => {
    setState(signedIn, {});
    const ui = await render(<RootLayout />);
    expect(texts(ui)).toEqual(['screen:onboarding']);
    expect(mockHide).toHaveBeenCalled();
  });

  it('signed in with an active league: the app screens', async () => {
    setState(signedIn, { activeLeague: league });
    const ui = await render(<RootLayout />);
    expect(texts(ui)).toEqual([
      'screen:index',
      'screen:(tabs)',
      'screen:league',
      'screen:game/[id]',
      'screen:new-game',
    ]);
  });

  it('an organization with no reachable league: the empty-organization screen and tabs (for Settings), no games', async () => {
    setState(signedIn, { activeOrganization: { id: 'O', name: 'Org', role: 'owner' } });
    const ui = await render(<RootLayout />);
    expect(texts(ui)).toEqual([
      'screen:index',
      'screen:(tabs)',
      'screen:league',
      'screen:empty-organization',
    ]);
  });

  it('shows the error state, with no routes, when memberships failed to load', async () => {
    setState(signedIn, { error: new Error('boom') });
    const ui = await render(<RootLayout />);
    expect(texts(ui)).toEqual(['memberships-error']);
    expect(mockHide).toHaveBeenCalled();
  });

  it('shows only the reset-password screen while a reset link is handled', async () => {
    for (const session of [signedIn, { session: null, loading: false }, { session: null, loading: true }]) {
      setState({ ...session, passwordRecovery: { status: 'verifying' } }, { activeLeague: league });
      const ui = await render(<RootLayout />);
      expect(texts(ui)).toEqual(['screen:reset-password']);
      await ui.unmount();
    }
    expect(mockHide).toHaveBeenCalled();
  });

  it('does not let onboarding swallow a reset of a user with no league', async () => {
    setState({ ...signedIn, passwordRecovery: { status: 'ready' } }, {});
    const ui = await render(<RootLayout />);
    expect(texts(ui)).toEqual(['screen:reset-password']);
  });

  it('shows a spinner, not a blank screen, when loading again after the splash is gone', async () => {
    setState(signedIn, { error: new Error('boom') });
    const ui = await render(<RootLayout />);
    expect(texts(ui)).toEqual(['memberships-error']);

    // Retry puts the memberships query back to pending.
    setState(signedIn, { loading: true });
    await ui.rerender(<RootLayout />);
    expect(texts(ui)).toEqual([]);
    expect(ui.getByLabelText('Loading')).toBeTruthy();
  });

  it('keeps the first load blank (the splash screen covers it)', async () => {
    setState(signedIn, { loading: true });
    const ui = await render(<RootLayout />);
    expect(ui.queryByLabelText('Loading')).toBeNull();
  });
});
