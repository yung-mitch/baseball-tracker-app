import { NativeTabs } from 'expo-router/unstable-native-tabs';

import { useResetTabsOnLeagueSwitch } from '@/hooks/use-reset-tabs-on-league-switch';
import { useTheme } from '@/hooks/use-theme';

export default function TabsLayout() {
  const theme = useTheme();
  // After a league switch, no tab keeps a screen of the old league open.
  useResetTabsOnLeagueSwitch();

  return (
    <NativeTabs
      tintColor={theme.accent}
      backgroundColor={theme.background}
      indicatorColor={theme.backgroundElement}>
      {/* Home is first, so it is the initial tab (native tabs open on the first trigger). */}
      <NativeTabs.Trigger name="home">
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="house" md="home" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="games">
        <NativeTabs.Trigger.Label>Games</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="baseball" md="sports_baseball" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="rosters">
        <NativeTabs.Trigger.Label>Rosters</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="person.3" md="groups" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="stats">
        <NativeTabs.Trigger.Label>Stats</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="chart.bar" md="bar_chart" />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="gearshape" md="settings" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
