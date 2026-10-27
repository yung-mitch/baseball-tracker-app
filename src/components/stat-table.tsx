import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { MIN_TOUCH } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type StatColumn = { label: string; width: number };
export type StatRow = {
  key: string;
  /** The first (label) cell. */
  label: string;
  cells: string[];
  onPress?: () => void;
  accessibilityLabel?: string;
};

/** A stats table that scrolls sideways inside itself, so the page never scrolls at phone width. */
export function StatTable({
  title,
  labelWidth = 120,
  columns,
  rows,
}: {
  title: string;
  labelWidth?: number;
  columns: StatColumn[];
  rows: StatRow[];
}) {
  const theme = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator accessibilityLabel={title}>
      <View>
        <View style={styles.row}>
          <View style={{ width: labelWidth }} />
          {columns.map((c) => (
            <ThemedText key={c.label} type="smallBold" themeColor="textSecondary" style={[styles.num, { width: c.width }]}>
              {c.label}
            </ThemedText>
          ))}
        </View>
        {rows.map((r) => {
          const content = (
            <View style={styles.row}>
              <ThemedText numberOfLines={1} style={[styles.label, { width: labelWidth }]}>
                {r.label}
              </ThemedText>
              {r.cells.map((cell, i) => (
                <ThemedText key={columns[i].label} style={[styles.num, { width: columns[i].width }]}>
                  {cell}
                </ThemedText>
              ))}
            </View>
          );
          return r.onPress ? (
            <Pressable
              key={r.key}
              accessibilityRole="button"
              accessibilityLabel={r.accessibilityLabel ?? r.label}
              onPress={r.onPress}
              style={({ pressed }) => [
                styles.line,
                { backgroundColor: theme.backgroundElement },
                pressed && styles.pressed,
              ]}>
              {content}
            </Pressable>
          ) : (
            <View key={r.key} style={[styles.line, { backgroundColor: theme.backgroundElement }]}>
              {content}
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  line: { minHeight: MIN_TOUCH, borderRadius: Spacing.two, marginTop: Spacing.one, justifyContent: 'center' },
  label: { paddingLeft: Spacing.two },
  num: { textAlign: 'center' },
  pressed: { opacity: 0.6 },
});
