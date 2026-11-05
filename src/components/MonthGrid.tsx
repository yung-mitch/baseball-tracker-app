import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { MIN_TOUCH } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { addMonths, dayLabel, monthMatrix, monthTitle } from '@/lib/calendar';

const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/**
 * A month of days, Sunday first, with previous and next month arrows. Presentational: the caller
 * owns the shown month (`year`, `month`) and the selected day. `marked` days get a dot and
 * ", games" in their label. Serves as the schedule form's date picker and the season calendar.
 */
export function MonthGrid({
  year,
  month,
  selected,
  marked,
  onSelect,
  onMonthChange,
}: {
  year: number;
  month: number;
  selected?: string | null;
  marked?: ReadonlySet<string>;
  onSelect: (date: string) => void;
  onMonthChange: (ym: { year: number; month: number }) => void;
}) {
  const theme = useTheme();
  const weeks = monthMatrix(year, month);
  return (
    <View style={styles.grid}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          hitSlop={4}
          onPress={() => onMonthChange(addMonths(year, month, -1))}
          style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}>
          <ThemedText type="smallBold">‹</ThemedText>
        </Pressable>
        <ThemedText type="smallBold" accessibilityRole="header">
          {monthTitle(year, month)}
        </ThemedText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          hitSlop={4}
          onPress={() => onMonthChange(addMonths(year, month, 1))}
          style={({ pressed }) => [styles.arrow, pressed && styles.pressed]}>
          <ThemedText type="smallBold">›</ThemedText>
        </Pressable>
      </View>
      <View style={styles.week} importantForAccessibility="no-hide-descendants">
        {WEEKDAY_INITIALS.map((d, i) => (
          <ThemedText key={i} type="labelSm" themeColor="onSurfaceVariant" style={styles.weekday}>
            {d}
          </ThemedText>
        ))}
      </View>
      {weeks.map((week, w) => (
        <View key={w} style={styles.week}>
          {week.map((date, i) => {
            if (date === null) return <View key={i} style={styles.cell} />;
            const isSelected = date === selected;
            const isMarked = marked?.has(date) ?? false;
            return (
              <View key={date} style={styles.cell}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${dayLabel(date)}${isMarked ? ', games' : ''}`}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => onSelect(date)}
                  style={({ pressed }) => [
                    styles.day,
                    isSelected && { backgroundColor: theme.primaryContainer },
                    pressed && styles.pressed,
                  ]}>
                  <ThemedText
                    style={{ color: isSelected ? theme.onPrimaryFill : theme.onSurface, fontWeight: isSelected ? '700' : '400' }}>
                    {Number(date.slice(8))}
                  </ThemedText>
                  {isMarked ? (
                    <View
                      style={[styles.dot, { backgroundColor: isSelected ? theme.onPrimaryFill : theme.primaryContainer }]}
                    />
                  ) : null}
                </Pressable>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: Spacing.xs },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { minWidth: MIN_TOUCH, minHeight: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center' },
  cell: { flex: 1, alignItems: 'center', minHeight: MIN_TOUCH },
  day: {
    width: '100%',
    maxWidth: MIN_TOUCH,
    aspectRatio: 1,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { position: 'absolute', bottom: 6, width: 5, height: 5, borderRadius: Radius.full },
  pressed: { opacity: 0.6 },
});
