import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren, ReactNode } from 'react';

import GamesLayout from '@/app/(tabs)/games/_layout';
import HomeLayout from '@/app/(tabs)/home/_layout';
import RostersLayout from '@/app/(tabs)/rosters/_layout';
import SettingsLayout from '@/app/(tabs)/settings/_layout';
import StatsLayout from '@/app/(tabs)/stats/_layout';
import { LeagueSwitcher } from '@/components/LeagueSwitcher';
import { useLeague } from '@/lib/league-context';
import { leagueContext, SOLO_USER } from '@/test/personas';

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
  return { Stack, useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }) };
});
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('@/components/BackButton', () => ({ backHeaderLeft: () => null }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));

const league = useLeague as jest.Mock;

/** The solo user: original owner of Hawks Spring 2026, viewer in Riverside Rec 10U. */
function soloContext(activeId: 'hawks' | 'riverside') {
  const activeLeague = SOLO_USER.leagues.find((l) => l.id === activeId)!;
  return {
    ...leagueContext('soloViewer'),
    memberships: SOLO_USER.leagues,
    activeLeague,
  };
}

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
    league.mockReturnValue(soloContext('hawks'));
    await render(<Layout />);
    expect(mockScreens.index.title).toBe(title);
    expect(mockScreens.index.headerTitle).toBeDefined();
  });

  it('pushed screens of those tabs, Rosters and Settings have none', async () => {
    league.mockReturnValue(soloContext('hawks'));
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
    league.mockReturnValue(leagueContext('owner'));
    const ui = await render(<LeagueSwitcher />);
    expect(ui.getByText('Sunday League')).toBeTruthy();
    expect(ui.queryByRole('button')).toBeNull();
    expect(ui.queryByText(/▾/)).toBeNull();
  });

  it('lists every league the user is in, with the role in each', async () => {
    league.mockReturnValue(soloContext('hawks'));
    const ui = await render(<LeagueSwitcher />);
    expect(ui.getByText('Hawks Spring 2026')).toBeTruthy();
    await fireEvent.press(ui.getByRole('button'));

    const rows = ui.getAllByRole('radio');
    expect(rows.map((r) => r.props.accessibilityLabel)).toEqual([
      'Hawks Spring 2026, Original owner',
      'Riverside Rec 10U, Viewer',
    ]);
  });

  it('selecting a league calls setActiveLeague and closes the sheet', async () => {
    const ctx = soloContext('hawks');
    league.mockReturnValue(ctx);
    const ui = await render(<LeagueSwitcher />);
    await fireEvent.press(ui.getByRole('button'));
    await fireEvent.press(ui.getByLabelText('Riverside Rec 10U, Viewer'));
    expect(ctx.setActiveLeague).toHaveBeenCalledWith('riverside');
    await waitFor(() => expect(ui.queryByText('Switch league')).toBeNull());
  });
});
