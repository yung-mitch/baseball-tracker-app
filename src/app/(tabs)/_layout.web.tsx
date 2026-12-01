import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Tabs } from 'expo-router/js-tabs';
import { StyleSheet, Text, View } from 'react-native';

import { FontFamily, fontFor, Radius } from '@/constants/theme';
import { useResetTabsOnLeagueSwitch } from '@/hooks/use-reset-tabs-on-league-switch';
import { useTheme } from '@/hooks/use-theme';

/** Material icons, matching the native tab bar's `md` symbols. */
const TABS = [
  { name: 'home', title: 'Home', icon: 'home' },
  { name: 'games', title: 'Games', icon: 'sports-baseball' },
  { name: 'rosters', title: 'Rosters', icon: 'groups' },
  { name: 'stats', title: 'Stats', icon: 'bar-chart' },
  { name: 'settings', title: 'Settings', icon: 'settings' },
] as const;

/**
 * Web tab bar. NativeTabs renders on the web as a pill fixed over the top of the page, which
 * covers each stack screen's header. This is an ordinary bar docked to the bottom, in the layout
 * flow, so it never overlaps a screen. Native platforms use _layout.tsx. It follows the design
 * system's navigation bar: Chalk White, a pine-tint pill behind the active icon, uppercase labels.
 */
export default function TabsLayout() {
  const theme = useTheme();
  // After a league switch, no tab keeps a screen of the old league open.
  useResetTabsOnLeagueSwitch();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.onSurface,
        tabBarInactiveTintColor: theme.onSurfaceVariant,
        tabBarStyle: {
          height: 76,
          paddingTop: 8,
          paddingBottom: 8,
          backgroundColor: theme.surfaceContainerLowest,
          borderTopColor: theme.chalkLine,
        },
        // Wide screens default to the label beside the icon; always stack it below, as on mobile.
        tabBarLabelPosition: 'below-icon',
        tabBarLabelStyle: styles.label,
      }}>
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            tabBarLabel: ({ focused, color }) => (
              <Text
                style={[
                  styles.label,
                  { color, fontFamily: fontFor(FontFamily.body, focused ? '700' : '600') },
                ]}>
                {tab.title}
              </Text>
            ),
            tabBarIcon: ({ focused }) => (
              <View
                style={[
                  styles.indicator,
                  focused && { backgroundColor: theme.primaryFixed },
                ]}>
                <MaterialIcons
                  aria-hidden
                  name={tab.icon}
                  size={24}
                  color={focused ? theme.onPrimaryFixed : theme.onSurfaceVariant}
                />
              </View>
            ),
          }}
        />
      ))}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  label: {
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.66,
    textTransform: 'uppercase',
    marginTop: 4,
  },
  indicator: {
    width: 56,
    height: 32,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
