import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { MIN_TOUCH } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Advance } from '@/lib/advances';

type Choice = { key: string; label: string; spoken: string; to: 1 | 2 | 3 | 4 | null; out: boolean };

const STAY: Choice = { key: 'stay', label: 'Stay', spoken: 'stays', to: null, out: false };
const BASE_CHOICES: readonly Choice[] = [
  { key: '1', label: '1st', spoken: 'to 1st', to: 1, out: false },
  { key: '2', label: '2nd', spoken: 'to 2nd', to: 2, out: false },
  { key: '3', label: '3rd', spoken: 'to 3rd', to: 3, out: false },
  { key: '4', label: 'Home', spoken: 'scores', to: 4, out: false },
];
const OUT: Choice = { key: 'out', label: 'Out', spoken: 'is out', to: null, out: true };

/**
 * What a runner can be scored as: Stay (not for the batter), then every base from his
 * own onward, then Home, then Out. The batter starts at the plate (base 0) so he gets 1st.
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

/** One runner's fate on the play: a single-choice row of Stay / bases / Home / Out. */
export function RunnerRow({
  label,
  advance,
  onChange,
}: {
  /** Who it is, e.g. "On 1st: Sam R." */
  label: string;
  advance: Advance;
  onChange: (next: Advance) => void;
}) {
  const theme = useTheme();
  const selected = selectedKey(advance);

  const choose = (choice: Choice) => {
    if (choice.out) onChange({ ...advance, is_out: true, to_base: null });
    else if (choice.key === 'stay') {
      onChange({ ...advance, is_out: false, to_base: advance.from_base as 1 | 2 | 3 });
    } else onChange({ ...advance, is_out: false, to_base: choice.to });
  };

  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <ThemedText type="smallBold" style={styles.label} numberOfLines={2}>
        {label}
      </ThemedText>
      <View style={styles.choices}>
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
                {
                  backgroundColor: isSelected ? theme.primaryContainer : theme.surfaceContainer,
                  borderColor: isSelected ? theme.primaryContainer : theme.surfaceContainerHighest,
                },
                pressed && styles.dim,
              ]}>
              <ThemedText
                style={[
                  styles.choiceText,
                  { color: isSelected ? theme.onPrimaryFill : theme.onSurface, fontWeight: isSelected ? '800' : '500' },
                  isSelected && styles.underline,
                ]}>
                {isSelected ? `✓ ${choice.label}` : choice.label}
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
  label: { width: 96, fontSize: 13, lineHeight: 16 },
  choices: { flex: 1, flexDirection: 'row', gap: Spacing.xs },
  choice: {
    flex: 1,
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    borderRadius: Spacing.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceText: { fontSize: 13, lineHeight: 16 },
  underline: { textDecorationLine: 'underline' },
  dim: { opacity: 0.6 },
});
