import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { MonthGrid } from '@/components/MonthGrid';
import { ThemedText } from '@/components/themed-text';
import { MIN_TOUCH, SecondaryButton } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { localDateTitle } from '@/lib/schedule';

const todayMonth = () => {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
};

const monthOf = (date: string) => {
  const [year, month] = date.split('-').map(Number);
  return { year, month };
};

/**
 * A date picked on a calendar (D-152): the field shows the date ("Sat, Aug 1, 2028") or a
 * placeholder, and tapping it opens a `MonthGrid` right below. Picking a day closes it. `value` is
 * `YYYY-MM-DD` or '' for no date; `openOn` is the date whose month the calendar opens on when the
 * field is empty (an end date opens on the start date's month).
 */
export function DateField({
  label,
  value,
  onChange,
  openOn,
  allowClear = true,
  placeholder = 'Pick a date',
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  openOn?: string;
  allowClear?: boolean;
  placeholder?: string;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(todayMonth);
  const shown = value ? localDateTitle(value) : null;

  const toggle = () => {
    if (!open) {
      const anchor = value || openOn;
      setView(anchor ? monthOf(anchor) : todayMonth());
    }
    setOpen(!open);
  };

  return (
    <View style={styles.field}>
      <ThemedText type="labelSm" themeColor="onSurfaceVariant">
        {label}
      </ThemedText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${shown ?? 'none chosen'}`}
        accessibilityHint="Opens a calendar"
        accessibilityState={{ expanded: open }}
        onPress={toggle}
        style={({ pressed }) => [
          styles.input,
          { backgroundColor: theme.surfaceContainerLowest, borderColor: open ? theme.primary : theme.outline },
          pressed && { opacity: 0.92 },
        ]}>
        <MaterialIcons name="event" size={20} color={theme.onSurfaceVariant} aria-hidden />
        <ThemedText style={[styles.flex, { color: shown ? theme.onSurface : theme.onSurfaceVariant }]}>
          {shown ?? placeholder}
        </ThemedText>
        <MaterialIcons name={open ? 'expand-less' : 'expand-more'} size={24} color={theme.onSurfaceVariant} aria-hidden />
      </Pressable>
      {open ? (
        <View style={[styles.calendar, { borderColor: theme.chalkLine }]}>
          <MonthGrid
            year={view.year}
            month={view.month}
            selected={value || null}
            onSelect={(date) => {
              onChange(date);
              setOpen(false);
            }}
            onMonthChange={setView}
          />
          {allowClear && value ? (
            <SecondaryButton
              label="Clear date"
              accessibilityLabel={`Clear ${label}`}
              onPress={() => {
                onChange('');
                setOpen(false);
              }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: Spacing.xs },
  flex: { flex: 1 },
  input: {
    minHeight: MIN_TOUCH,
    borderRadius: Radius.default,
    borderWidth: 1.5,
    paddingHorizontal: Spacing.md - 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  calendar: { borderWidth: 1, borderRadius: Radius.default, padding: Spacing.sm, gap: Spacing.sm },
});
