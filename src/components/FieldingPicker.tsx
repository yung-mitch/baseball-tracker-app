import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { MIN_TOUCH } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { FIELD_POSITIONS } from '@/lib/fielding';

type Props = {
  /** "Fielded by" / "Put out by": tap order is the sequence. "Error by": one choice. */
  title: 'Fielded by' | 'Put out by' | 'Error by';
  mode: 'sequence' | 'single';
  value: readonly number[];
  onChange: (next: number[]) => void;
  disabled?: boolean;
};

/** Position chips 1-9 (P to RF). In sequence mode a clear button empties the list. */
export function FieldingPicker({ title, mode, value, onChange, disabled = false }: Props) {
  const theme = useTheme();
  const press = (position: number) => {
    if (mode === 'single') onChange(value[0] === position ? [] : [position]);
    else onChange([...value, position]);
  };

  return (
    <View style={styles.group}>
      <View style={styles.header}>
        <ThemedText type="smallBold" themeColor="onSurfaceVariant" style={styles.flex}>
          {title}
          {value.length > 0 ? `: ${value.join('-')}` : mode === 'single' ? '' : ' (optional)'}
        </ThemedText>
        {mode === 'sequence' && value.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear fielders"
            accessibilityState={{ disabled }}
            disabled={disabled}
            hitSlop={8}
            onPress={() => onChange([])}
            style={styles.clear}>
            <ThemedText type="smallBold" style={{ color: theme.primary }}>
              Clear
            </ThemedText>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.chips}>
        {FIELD_POSITIONS.map((p) => {
          const selected = value.includes(p.position);
          return (
            <Pressable
              key={p.position}
              accessibilityRole={mode === 'single' ? 'radio' : 'button'}
              accessibilityLabel={`${title} ${p.position} ${p.label}`}
              accessibilityState={{ selected, disabled }}
              disabled={disabled}
              onPress={() => press(p.position)}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor: selected ? theme.primaryContainer : theme.surfaceContainer,
                  borderColor: selected ? theme.primaryContainer : theme.surfaceContainerHighest,
                },
                (pressed || disabled) && styles.dim,
              ]}>
              <ThemedText
                style={{ color: selected ? theme.onPrimaryFill : theme.onSurface, fontWeight: selected ? '800' : '500' }}>
                {selected ? `✓ ${p.position}` : String(p.position)}
              </ThemedText>
              <ThemedText type="small" style={{ color: selected ? theme.onPrimaryFill : theme.onSurfaceVariant }}>
                {p.label}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  group: { gap: Spacing.xs },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  clear: { minHeight: 28, justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
  chip: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    flexGrow: 1,
    flexBasis: '9%',
    borderRadius: Spacing.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dim: { opacity: 0.5 },
});
