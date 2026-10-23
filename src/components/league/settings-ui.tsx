import type { PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Small heading above a group of settings. */
export function SectionTitle({ children }: PropsWithChildren) {
  return (
    <ThemedText type="smallBold" themeColor="textSecondary" accessibilityRole="header" style={styles.section}>
      {children}
    </ThemedText>
  );
}

/** A rounded panel on the element background. */
export function Card({ children }: PropsWithChildren) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.backgroundElement }]}>{children}</View>;
}

/** A read-only tag, e.g. a role or an invite status. */
export function Pill({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'good' | 'muted' }) {
  const theme = useTheme();
  const color = tone === 'good' ? theme.success : tone === 'muted' ? theme.textSecondary : theme.text;
  return (
    <View style={[styles.pill, { backgroundColor: theme.backgroundSelected }]}>
      <ThemedText type="small" style={{ color }}>
        {label}
      </ThemedText>
    </View>
  );
}

export function PillRow({ children }: PropsWithChildren) {
  return <View style={styles.pills}>{children}</View>;
}

/** Shown when a settings screen is opened by someone whose role does not allow it. */
export function NoAccess({ message }: { message: string }) {
  return (
    <View style={styles.noAccess}>
      <ThemedText themeColor="textSecondary">{message}</ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { textTransform: 'uppercase', marginTop: Spacing.two },
  card: { borderRadius: Spacing.three, padding: Spacing.three, gap: Spacing.two },
  pill: { borderRadius: Spacing.two, paddingHorizontal: Spacing.two, paddingVertical: Spacing.half },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one },
  noAccess: { flex: 1, padding: Spacing.four, alignItems: 'center', justifyContent: 'center' },
});
