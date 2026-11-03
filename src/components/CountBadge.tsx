import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

/** Balls, strikes and fouls. Colour is a hint only: every figure is also written out. */
export function CountBadge({
  balls,
  strikes,
  fouls,
}: {
  balls: number;
  strikes: number;
  fouls: number;
}) {
  const theme = useTheme();
  const items = [
    { key: 'balls', label: 'B', value: balls, color: theme.primaryContainer },
    { key: 'strikes', label: 'S', value: strikes, color: theme.secondary },
    { key: 'fouls', label: 'F', value: fouls, color: theme.onSurfaceVariant },
  ];

  return (
    <View
      accessible
      accessibilityLabel={`Count: ${plural(balls, 'ball')}, ${plural(strikes, 'strike')}, ${plural(fouls, 'foul')}`}
      style={styles.row}>
      {items.map((item) => (
        <View
          key={item.key}
          testID={`count-${item.key}`}
          style={[styles.pill, { borderColor: item.color, backgroundColor: theme.surfaceContainer }]}>
          <ThemedText type="smallBold" style={{ color: item.color }}>
            {item.label}
          </ThemedText>
          <ThemedText type="smallBold">{String(item.value)}</ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: Spacing.sm },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    borderWidth: 2,
    borderRadius: Spacing.md,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: Spacing.xs,
  },
});
