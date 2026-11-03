import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { MIN_TOUCH } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';
import type { Advance } from '@/lib/advances';

type Choice = { key: string; label: string; spoken: string; to: 1 | 2 | 3 | 4 | null; out: boolean };

const STAY: Choice = { key: 'stay', label: 'Stay', spoken: 'stays', to: null, out: false };
const BASE_CHOICES: readonly Choice[] = [
  { key: '1', label: '1st', spoken: 'to 1st', to: 1, out: false },
  { key: '2', label: '2nd', spoken: 'to 2nd', to: 2, out: false },
  { key: '3', label: '3rd', spoken: 'to 3rd', to: 3, out: false },
  { key: '4', label: 'Scores', spoken: 'scores', to: 4, out: false },
];
const OUT: Choice = { key: 'out', label: 'Out', spoken: 'is out', to: null, out: true };

/**
 * What a runner can be scored as: Stay (not for the batter), then every base from his
 * own onward, then Scores (home), then Out. The batter starts at the plate (base 0) so he gets 1st.
 */
export function choicesFor(fromBase: 0 | 1 | 2 | 3): Choice[] {
  const ahead = BASE_CHOICES.filter((c) => (c.to as number) > fromBase);
  return fromBase === 0 ? [...ahead, OUT] : [STAY, ...ahead, OUT];
}

function selectedKey(advance: Advance): string {
  if (advance.is_out) return 'out';
  return advance.to_base === null || advance.to_base === advance.from_base
    ? 'stay'
    : String(advance.to_base);
}

/**
 * One runner's fate on the play, on one row: who it is (`name` over `from`, e.g. "#7 Reyes" /
 * "from 1st") beside a segmented Stay / bases / Scores / Out picker. The picked segment is raised
 * and bold; Out is in clay and says so.
 */
export function RunnerRow({
  label,
  name,
  from,
  advance,
  onChange,
}: {
  /** Who it is, for screen readers, e.g. "On 1st: Sam R." */
  label: string;
  /** The visible name; defaults to `label`. */
  name?: string;
  /** The visible second line, e.g. "from 1st" or "batter". */
  from?: string;
  advance: Advance;
  onChange: (next: Advance) => void;
}) {
  const theme = useTheme();
  const { shadowCard } = useElevation();
  const selected = selectedKey(advance);

  const choose = (choice: Choice) => {
    if (choice.out) onChange({ ...advance, is_out: true, to_base: null });
    else if (choice.key === 'stay') {
      onChange({ ...advance, is_out: false, to_base: advance.from_base as 1 | 2 | 3 });
    } else onChange({ ...advance, is_out: false, to_base: choice.to });
  };

  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <View style={styles.label}>
        <ThemedText type="smallBold" numberOfLines={1} style={styles.name}>
          {name ?? label}
        </ThemedText>
        {from ? (
          <ThemedText type="labelSm" themeColor="onSurfaceVariant" numberOfLines={1} style={styles.from}>
            {from}
          </ThemedText>
        ) : null}
      </View>
      <View style={[styles.track, { backgroundColor: theme.surfaceVariant }]}>
        {choicesFor(advance.from_base).map((choice) => {
          const isSelected = choice.key === selected;
          return (
            <Pressable
              key={choice.key}
              accessibilityRole="radio"
              accessibilityLabel={`${label} ${choice.spoken}`}
              accessibilityState={{ selected: isSelected }}
              onPress={() => choose(choice)}
              style={({ pressed }) => [
                styles.choice,
                isSelected && { backgroundColor: theme.surfaceContainerLowest, boxShadow: shadowCard },
                pressed && styles.dim,
              ]}>
              <ThemedText
                type="labelMd"
                style={[
                  styles.choiceText,
                  {
                    color: choice.out ? theme.secondary : isSelected ? theme.onSurface : theme.onSurfaceVariant,
                    fontWeight: isSelected ? '800' : '700',
                  },
                ]}>
                {choice.label}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, minHeight: MIN_TOUCH },
  label: { width: 84 },
  name: { fontSize: 13, lineHeight: 16 },
  from: { textTransform: 'none', letterSpacing: 0, fontWeight: '600' },
  track: {
    flex: 1,
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: Radius.default,
  },
  choice: { flex: 1, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  choiceText: { fontSize: 12, textTransform: 'none', letterSpacing: 0 },
  dim: { opacity: 0.6 },
});
