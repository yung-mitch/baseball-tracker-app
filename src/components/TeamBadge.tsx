import { StyleSheet, Text, View } from 'react-native';

import { resolveFont } from '@/components/themed-text';
import { FontFamily, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { badgeTextColor, defaultAbbreviation, isHexColor } from '@/lib/team';

/** What a badge needs from a team. Missing pieces fall back to the theme's primary-container and `defaultAbbreviation`. */
export type BadgeTeam = {
  name: string;
  abbreviation?: string | null;
  primaryColor?: string | null;
};

const SIZES = {
  xs: { minWidth: 20, height: 20, fontSize: 9, paddingHorizontal: Spacing.xxs },
  sm: { minWidth: 24, height: 24, fontSize: 10, paddingHorizontal: Spacing.xs },
  md: { minWidth: 32, height: 32, fontSize: 12, paddingHorizontal: Spacing.xs },
  lg: { minWidth: 40, height: 40, fontSize: 16, paddingHorizontal: Spacing.sm },
} as const;

/**
 * A round crest with the team's abbreviation (a pill when it is longer than two letters): the team's primary colour (or the theme's primary-container)
 * with black or white text, whichever contrasts more (`badgeTextColor`). It is decoration next to
 * the team's name, so screen readers skip it.
 */
export function TeamBadge({ team, size = 'sm' }: { team: BadgeTeam; size?: keyof typeof SIZES }) {
  const theme = useTheme();
  const background = team.primaryColor && isHexColor(team.primaryColor) ? team.primaryColor : theme.primaryContainer;
  const label = team.abbreviation || defaultAbbreviation(team.name) || '?';
  const s = SIZES[size];
  return (
    <View
      testID="team-badge"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.badge,
        { backgroundColor: background, minWidth: s.minWidth, height: s.height, paddingHorizontal: s.paddingHorizontal },
      ]}>
      <Text
        numberOfLines={1}
        style={[styles.text, { color: badgeTextColor(background), fontSize: s.fontSize }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  text: resolveFont({ fontFamily: FontFamily.display, fontWeight: '700', letterSpacing: 0.2 }),
});
