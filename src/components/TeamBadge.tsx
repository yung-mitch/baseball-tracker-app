import { StyleSheet, Text, View } from 'react-native';

import { resolveFont } from '@/components/themed-text';
import { FontFamily, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { badgeTextColor, defaultAbbreviation, isHexColor } from '@/lib/team';

/** What a badge needs from a team. Missing pieces fall back to the theme's primary-container and `defaultAbbreviation`. */
export type BadgeTeam = {
  name: string;
  abbreviation?: string | null;
  primaryColor?: string | null;
};

const SIZES = {
  xs: { size: 20, fontSize: 9 },
  sm: { size: 24, fontSize: 10 },
  md: { size: 32, fontSize: 12 },
  lg: { size: 40, fontSize: 16 },
} as const;

/** Longer abbreviations shrink to stay inside the circle. */
const fit = (fontSize: number, length: number) => (length <= 2 ? fontSize : length === 3 ? fontSize * 0.85 : fontSize * 0.7);

/**
 * A round crest with the team's abbreviation (smaller type for three or four letters, so every
 * crest is the same circle and names beside it line up): the team's primary colour (or the theme's
 * primary-container) with black or white text, whichever contrasts more (`badgeTextColor`). It is decoration next to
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
        { backgroundColor: background, width: s.size, height: s.size },
      ]}>
      <Text
        numberOfLines={1}
        style={[styles.text, { color: badgeTextColor(background), fontSize: fit(s.fontSize, label.length) }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  text: resolveFont({ fontFamily: FontFamily.display, fontWeight: '700', letterSpacing: 0 }),
});
