import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing, Touch } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';

function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

export const countLabel = (balls: number, strikes: number, fouls: number) =>
  `Count: ${plural(balls, 'ball')}, ${plural(strikes, 'strike')}, ${plural(fouls, 'foul')}`;

export const outsLabel = (outs: number) => plural(outs, 'out');

/** Filled and empty beads; filled ones in `color`, empty ones outlined, so shape carries the count. */
function Beads({ filled, slots, color, outline, size }: { filled: number; slots: number; color: string; outline: string; size: number }) {
  return (
    <View style={styles.beads}>
      {Array.from({ length: slots }, (_, i) => (
        <View
          key={i}
          style={[
            { width: size, height: size, borderRadius: Radius.full },
            i < filled ? { backgroundColor: color } : { borderWidth: 1.5, borderColor: outline },
          ]}
        />
      ))}
    </View>
  );
}

/**
 * The compact count for the pine score card: "B-S" figures (fouls after them when there are any)
 * and three out dots. Every figure is also in the accessibility label.
 */
export function CountBadge({
  balls,
  strikes,
  fouls,
  outs,
}: {
  balls: number;
  strikes: number;
  fouls: number;
  outs?: number;
}) {
  const theme = useTheme();
  return (
    <View style={styles.compact}>
      <View accessible accessibilityLabel={countLabel(balls, strikes, fouls)}>
        <ThemedText type="labelMd" style={[styles.figures, { color: theme.onPrimaryFill }]}>
          {`${balls}-${strikes}${fouls > 0 ? ` · ${fouls}F` : ''}`}
        </ThemedText>
      </View>
      {outs !== undefined ? (
        <View accessible accessibilityRole="image" accessibilityLabel={outsLabel(outs)}>
          <Beads filled={outs} slots={3} color={theme.secondaryFixedDim} outline={theme.onPrimaryContainer} size={8} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * The live counters of the Pitch screen (D-84): balls, strikes and outs as 64 pt modules with
 * beads, 16 pt apart. Balls are pine, strikes clay, outs `inverse-surface`, each with its word.
 * Fouls show as a figure under the strikes label when there are any.
 */
export function CountBeads({
  balls,
  strikes,
  fouls,
  outs,
}: {
  balls: number;
  strikes: number;
  fouls: number;
  outs: number;
}) {
  const theme = useTheme();
  const { cardBorderWidth } = useElevation();
  const module = [
    styles.module,
    { backgroundColor: theme.surfaceContainerLowest, borderColor: theme.chalkLine, borderWidth: cardBorderWidth },
  ];
  return (
    <View style={styles.counters}>
      <View accessible accessibilityLabel={countLabel(balls, strikes, fouls)} style={styles.countPair}>
        <View testID="count-balls" style={module}>
          <ThemedText type="labelSm" themeColor="onSurfaceVariant">
            Balls
          </ThemedText>
          <Beads filled={balls} slots={3} color={theme.primaryContainer} outline={theme.outline} size={14} />
        </View>
        <View testID="count-strikes" style={module}>
          <ThemedText type="labelSm" themeColor="onSurfaceVariant">
            {fouls > 0 ? `Strikes · ${fouls}F` : 'Strikes'}
          </ThemedText>
          <Beads filled={strikes} slots={2} color={theme.secondary} outline={theme.outline} size={14} />
        </View>
      </View>
      <View testID="count-outs" accessible accessibilityLabel={outsLabel(outs)} style={[module, styles.outs]}>
        <ThemedText type="labelSm" themeColor="onSurfaceVariant">
          Outs
        </ThemedText>
        <Beads filled={outs} slots={2} color={theme.inverseSurface} outline={theme.outline} size={14} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  compact: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  figures: { fontWeight: '700', fontSize: 13, fontVariant: ['tabular-nums'], textTransform: 'none' },
  beads: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  counters: { flexDirection: 'row', gap: Spacing.md },
  countPair: { flex: 2, flexDirection: 'row', gap: Spacing.md },
  module: {
    flex: 1,
    height: Touch.counter,
    borderRadius: Radius.default,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  outs: { flex: 1 },
});
