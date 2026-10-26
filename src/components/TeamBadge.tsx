import { StyleSheet, Text, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { badgeTextColor, defaultAbbreviation, isHexColor } from '@/lib/team';

/** What a badge needs from a team. Missing pieces fall back to the theme accent and `defaultAbbreviation`. */
export type BadgeTeam = {
  name: string;
  abbreviation?: string | null;
  primaryColor?: string | null;
};

const SIZES = {
  sm: { minWidth: 32, height: 22, fontSize: 11, paddingHorizontal: Spacing.one },
  md: { minWidth: 44, height: 30, fontSize: 14, paddingHorizontal: Spacing.two },
} as const;

/**
 * A coloured chip with the team's abbreviation: the team's primary colour (or the theme accent)
 * with black or white text, whichever contrasts more (`badgeTextColor`). It is decoration next to
 * the team's name, so screen readers skip it.
 */
export function TeamBadge({ team, size = 'sm' }: { team: BadgeTeam; size?: 'sm' | 'md' }) {
  const theme = useTheme();
  const background = team.primaryColor && isHexColor(team.primaryColor) ? team.primaryColor : theme.accent;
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
  badge: { borderRadius: Spacing.one, alignItems: 'center', justifyContent: 'center' },
  text: { fontWeight: '700', letterSpacing: 0.5 },
});
