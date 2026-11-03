import type { PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Small heading above a group of settings. */
export function SectionTitle({ children }: PropsWithChildren) {
  return (
    <ThemedText type="smallBold" themeColor="onSurfaceVariant" accessibilityRole="header" style={styles.section}>
      {children}
    </ThemedText>
  );
}

/** A rounded panel on the element background. */
export function Card({ children }: PropsWithChildren) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.surfaceContainer }]}>{children}</View>;
}

/** A read-only tag, e.g. a role or an invite status. */
export function Pill({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'good' | 'muted' }) {
  const theme = useTheme();
  const color = tone === 'good' ? theme.primary : tone === 'muted' ? theme.onSurfaceVariant : theme.onSurface;
  return (
    <View style={[styles.pill, { backgroundColor: theme.surfaceContainerHighest }]}>
      <ThemedText type="small" style={{ color }}>
        {label}
      </ThemedText>
    </View>
  );
}

export function PillRow({ children }: PropsWithChildren) {
  return <View style={styles.pills}>{children}</View>;
}

const styles = StyleSheet.create({
  section: { textTransform: 'uppercase', marginTop: Spacing.sm },
  card: { borderRadius: Spacing.md, padding: Spacing.md, gap: Spacing.sm },
  pill: { borderRadius: Spacing.sm, paddingHorizontal: Spacing.sm, paddingVertical: Spacing.xxs },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
});
