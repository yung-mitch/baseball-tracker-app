import { Tabs } from 'expo-router/js-tabs';

import { useResetTabsOnLeagueSwitch } from '@/hooks/use-reset-tabs-on-league-switch';
import { useTheme } from '@/hooks/use-theme';

const TABS = [
  { name: 'home', title: 'Home' },
  { name: 'games', title: 'Games' },
  { name: 'rosters', title: 'Rosters' },
  { name: 'stats', title: 'Stats' },
  { name: 'settings', title: 'Settings' },
] as const;

/**
 * Web tab bar. NativeTabs renders on the web as a pill fixed over the top of the page, which
 * covers each stack screen's header. This is an ordinary bar docked to the bottom, in the layout
 * flow, so it never overlaps a screen. Native platforms use _layout.tsx.
 */
export default function TabsLayout() {
  const theme = useTheme();
  // After a league switch, no tab keeps a screen of the old league open.
  useResetTabsOnLeagueSwitch();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.accent,
        tabBarInactiveTintColor: theme.textSecondary,
        tabBarStyle: { backgroundColor: theme.background, borderTopColor: theme.backgroundSelected },
        tabBarLabelStyle: { fontSize: 14 },
        tabBarIconStyle: { display: 'none' },
      }}>
      {TABS.map((tab) => (
        <Tabs.Screen key={tab.name} name={tab.name} options={{ title: tab.title }} />
      ))}
    </Tabs>
  );
}
