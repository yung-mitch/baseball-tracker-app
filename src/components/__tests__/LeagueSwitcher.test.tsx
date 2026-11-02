import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren, ReactNode } from 'react';

import GamesLayout from '@/app/(tabs)/games/_layout';
import HomeLayout from '@/app/(tabs)/home/_layout';
import RostersLayout from '@/app/(tabs)/rosters/_layout';
import SettingsLayout from '@/app/(tabs)/settings/_layout';
import SettingsScreen from '@/app/(tabs)/settings/index';
import StatsLayout from '@/app/(tabs)/stats/_layout';
import { EmptyOrganization } from '@/components/EmptyOrganization';
import { LeagueSwitcher } from '@/components/LeagueSwitcher';
import { useSession } from '@/lib/auth';
import { LeagueProvider, useLeague } from '@/lib/league-context';
import { supabase } from '@/lib/supabase';
import { leagueContext, makeLeague, mixedContext } from '@/test/personas';

const mockPush = jest.fn();

type ScreenOptions = { title?: string; headerTitle?: () => ReactNode };
const mockScreens: Record<string, ScreenOptions> = {};

jest.mock('expo-router', () => {
  function Stack({ children }: PropsWithChildren) {
    return <>{children}</>;
  }
  function Screen({ name, options }: { name: string; options?: ScreenOptions }) {
    mockScreens[name] = options ?? {};
    return null;
  }
  Stack.Screen = Screen;
  return { Stack, useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }) };
});
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/league-api', () => ({
  useMyProfile: () => ({ data: { displayName: 'Ann' }, isError: false }),
  useUpdateMyProfile: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/hooks/use-sign-out', () => ({
  useSignOut: () => ({ signOut: jest.fn(), signingOut: false, error: null }),
}));
jest.mock('@/components/BackButton', () => ({ backHeaderLeft: () => null }));
jest.mock('@/lib/league-context', () => ({
  ...jest.requireActual('@/lib/league-context'),
  useLeague: jest.fn(),
}));

const league = useLeague as jest.Mock;
const mockedSession = useSession as jest.Mock;
const rpc = supabase.rpc as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(mockScreens)) delete mockScreens[k];
});

describe('the switcher is on Home, Games and Stats only', () => {
  it.each([
    ['Home', HomeLayout],
    ['Games', GamesLayout],
    ['Stats', StatsLayout],
  ])('%s has it as the header title of its first screen', async (title, Layout) => {
    league.mockReturnValue(mixedContext('og'));
    await render(<Layout />);
    expect(mockScreens.index.title).toBe(title);
    expect(mockScreens.index.headerTitle).toBeDefined();
  });

  it('pushed screens of those tabs, Rosters and Settings have none', async () => {
    league.mockReturnValue(mixedContext('og'));
    for (const Layout of [HomeLayout, GamesLayout, StatsLayout]) {
      for (const k of Object.keys(mockScreens)) delete mockScreens[k];
      await render(<Layout />);
      for (const [name, options] of Object.entries(mockScreens)) {
        if (name !== 'index') expect(options.headerTitle).toBeUndefined();
      }
    }
    for (const Layout of [RostersLayout, SettingsLayout]) {
      for (const k of Object.keys(mockScreens)) delete mockScreens[k];
      await render(<Layout />);
      for (const options of Object.values(mockScreens)) {
        expect(options.headerTitle).toBeUndefined();
      }
    }
  });
});

describe('LeagueSwitcher', () => {
  it('is plain text with one league', async () => {
    league.mockReturnValue(leagueContext('commissioner'));
    const ui = await render(<LeagueSwitcher />);
    expect(ui.getByText('Sunday League')).toBeTruthy();
    expect(ui.queryByRole('button')).toBeNull();
    expect(ui.queryByText(/▾/)).toBeNull();
  });

  it("lists only the active organization's leagues, with the role in each", async () => {
    const sp = mixedContext('sp');
    const second = makeLeague({
      id: 'sp-majors',
      name: 'Springfield Majors',
      organizationId: 'sp',
      role: 'viewer',
    });
    league.mockReturnValue({
      ...sp,
      memberships: [...sp.memberships, second],
      leaguesInActiveOrg: [...sp.leaguesInActiveOrg, second],
    });
    const ui = await render(<LeagueSwitcher />);
    expect(ui.getByText('Springfield Minors')).toBeTruthy();
    await fireEvent.press(ui.getByRole('button'));

    const rows = ui.getAllByRole('radio');
    expect(rows.map((r) => r.props.accessibilityLabel)).toEqual([
      'Springfield Minors, Commissioner',
      'Springfield Majors, Viewer',
    ]);
    // Never another organization's leagues.
    expect(ui.queryByText('Ogdenville League')).toBeNull();
    expect(ui.queryByText('Shelbyville League')).toBeNull();
  });

  it('selecting a league calls setActiveLeague and closes the sheet', async () => {
    const ctx = mixedContext('sp');
    const second = makeLeague({
      id: 'sp-majors',
      name: 'Springfield Majors',
      organizationId: 'sp',
      role: 'viewer',
    });
    league.mockReturnValue({ ...ctx, leaguesInActiveOrg: [...ctx.leaguesInActiveOrg, second] });
    const ui = await render(<LeagueSwitcher />);
    await fireEvent.press(ui.getByRole('button'));
    await fireEvent.press(ui.getByLabelText('Springfield Majors, Viewer'));
    expect(ctx.setActiveLeague).toHaveBeenCalledWith('sp-majors');
    await waitFor(() => expect(ui.queryByText('Switch league')).toBeNull());
  });
});

describe('Settings organization switching', () => {
  it('hides the picker with one organization', async () => {
    league.mockReturnValue(leagueContext('orgOwner'));
    const ui = await render(<SettingsScreen />);
    expect(ui.queryByText('Switch organization')).toBeNull();
    expect(ui.queryByText('Switch league')).toBeNull();
  });

  it('switches with setActiveOrganization and links to the Organization screen', async () => {
    const ctx = mixedContext('og');
    league.mockReturnValue(ctx);
    const ui = await render(<SettingsScreen />);
    expect(ui.getByLabelText('Ogdenville, Owner').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(ui.getByLabelText('Shelbyville, Through a league'));
    expect(ctx.setActiveOrganization).toHaveBeenCalledWith('sh');
    await fireEvent.press(ui.getByLabelText('Organization'));
    expect(mockPush).toHaveBeenCalledWith('/settings/organization');
  });

  it('shows no Organization link to a user with no organization role', async () => {
    league.mockReturnValue(mixedContext('sh'));
    const ui = await render(<SettingsScreen />);
    expect(ui.queryByLabelText('Organization')).toBeNull();
  });
});

describe('switching organization lands on the remembered league (real provider)', () => {
  const raw = (id: string, name: string, organization_id: string) => ({
    id,
    name,
    organization_id,
    role: 'commissioner',
    effective_role: 'commissioner',
    role_source: 'direct',
    teams: [],
  });
  const PAYLOAD = {
    is_super_admin: false,
    organizations: [
      { id: 'o1', name: 'Alpha Org', role: 'owner' },
      { id: 'o2', name: 'Beta Org', role: 'owner' },
    ],
    leagues: [raw('a1', 'Alpha One', 'o1'), raw('b1', 'Beta One', 'o2'), raw('b2', 'Beta Two', 'o2')],
  };

  it('lands on that organization\'s last league, and the switcher lists only its leagues', async () => {
    const real = jest.requireActual('@/lib/league-context') as typeof import('@/lib/league-context');
    league.mockImplementation(real.useLeague);
    mockedSession.mockReturnValue({ session: { user: { id: 'u1' } }, loading: false });
    rpc.mockResolvedValue({ data: PAYLOAD, error: null });
    await AsyncStorage.clear();
    await AsyncStorage.setItem('mllb.lastLeague.u1.o2', 'b2');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const ui = await render(
      <QueryClientProvider client={client}>
        <LeagueProvider>
          <LeagueSwitcher />
          <SettingsScreen />
        </LeagueProvider>
      </QueryClientProvider>
    );
    // Alpha Org first, one league: plain text, no sheet.
    await waitFor(() => expect(ui.getAllByText('Alpha One').length).toBeGreaterThan(0));
    expect(ui.queryByLabelText('Alpha One, switch league')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Beta Org, Owner'));
    // Beta Org's remembered league (b2), not its first.
    await waitFor(() => expect(ui.getByLabelText('Beta Two, switch league')).toBeTruthy());

    await fireEvent.press(ui.getByLabelText('Beta Two, switch league'));
    const labels = ui.getAllByRole('radio').map((r) => r.props.accessibilityLabel);
    expect(labels).toEqual(
      expect.arrayContaining(['Beta One, Commissioner', 'Beta Two, Commissioner'])
    );
    expect(labels).not.toContain('Alpha One, Commissioner');
  });
});

describe('EmptyOrganization', () => {
  function emptyOrg(persona: 'orgOwner' | 'orgAdmin' | 'orgViewer') {
    const ctx = leagueContext(persona);
    league.mockReturnValue({ ...ctx, memberships: [], activeLeague: null, leaguesInActiveOrg: [] });
    return ctx;
  }

  it.each(['orgOwner', 'orgAdmin'] as const)('%s sees "Add your first league"', async (persona) => {
    emptyOrg(persona);
    const ui = await render(<EmptyOrganization />);
    expect(ui.queryByText(/have access/)).toBeNull();
    await fireEvent.press(ui.getByLabelText('Add your first league'));
    expect(mockPush).toHaveBeenCalledWith('/settings/organization/new-league');
  });

  it('an organization viewer is told they have no access, with no way to add a league', async () => {
    emptyOrg('orgViewer');
    const ui = await render(<EmptyOrganization />);
    expect(
      ui.getByText("You don't have access to a league in this organization yet")
    ).toBeTruthy();
    expect(ui.queryByLabelText('Add your first league')).toBeNull();
  });

  it('offers the organization picker and Settings, so the user can switch', async () => {
    const ctx = mixedContext('og');
    league.mockReturnValue({ ...ctx, memberships: [], activeLeague: null, leaguesInActiveOrg: [] });
    const ui = await render(<EmptyOrganization />);
    await fireEvent.press(ui.getByLabelText('Springfield, Through a league'));
    expect(ctx.setActiveOrganization).toHaveBeenCalledWith('sp');
    await fireEvent.press(ui.getByLabelText('Settings'));
    expect(mockPush).toHaveBeenCalledWith('/settings');
  });
});
