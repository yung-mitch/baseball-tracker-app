import type { PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Card as UiCard, SectionHeading } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Heading above a group of settings: Outfit, uppercase, leather, over a chalk rule. */
export function SectionTitle({ children }: PropsWithChildren) {
  return (
    <View style={styles.section}>
      <SectionHeading>{children}</SectionHeading>
    </View>
  );
}

/** A Chalk White card for a group's summary (an organization, a league). */
export function Card({ children }: PropsWithChildren) {
  return <UiCard style={styles.card}>{children}</UiCard>;
}

/** A read-only tag, e.g. a role or an invite status. The word carries the meaning. */
export function Pill({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'good' | 'muted' }) {
  const theme = useTheme();
  const color = tone === 'good' ? theme.primary : tone === 'muted' ? theme.onSurfaceVariant : theme.onSurface;
  return (
    <View
      style={[
        styles.pill,
        {
          backgroundColor: tone === 'good' ? theme.primaryFixed : theme.surfaceContainerLowest,
          borderColor: tone === 'good' ? theme.primaryFixed : theme.tertiaryContainer,
        },
      ]}>
      <ThemedText type="labelSm" style={{ color: tone === 'good' ? theme.onPrimaryFixed : color }}>
        {label}
      </ThemedText>
    </View>
  );
}

export function PillRow({ children }: PropsWithChildren) {
  return <View style={styles.pills}>{children}</View>;
}

const styles = StyleSheet.create({
  section: { marginTop: Spacing.sm },
  card: { padding: Spacing.md, gap: Spacing.xs },
  pill: {
    minHeight: 24,
    justifyContent: 'center',
    borderRadius: Radius.full,
    borderWidth: 1,
    paddingHorizontal: 10,
  },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
});
