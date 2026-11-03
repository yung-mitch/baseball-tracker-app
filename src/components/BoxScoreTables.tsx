import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { baserunningNotes, type BattingLine, type BattingTotals, type PitchingLine } from '@/lib/box-score';
import { formatInnings } from '@/lib/format';

const NUM_WIDTH = 36;
const WIDE_NUM_WIDTH = 44;
const NAME_MIN_WIDTH = 132;

function playerLabel(line: { name: string; jersey: string | null }, order?: number | null): string {
  const prefix = order ? `${order}. ` : '';
  return `${prefix}${line.name}${line.jersey ? ` #${line.jersey}` : ''}`;
}

type Cell = { text: string; label?: string; wide?: boolean };

function TableRow({
  name,
  cells,
  header,
  total,
  accessibilityLabel,
}: {
  name: string;
  cells: Cell[];
  header?: boolean;
  total?: boolean;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const bold = header || total;
  return (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.row,
        header && { borderBottomColor: theme.surfaceContainerHighest, borderBottomWidth: 1 },
        total && { borderTopColor: theme.surfaceContainerHighest, borderTopWidth: 1 },
      ]}>
      <ThemedText
        type={bold ? 'smallBold' : 'small'}
        themeColor={header ? 'onSurfaceVariant' : undefined}
        numberOfLines={1}
        style={styles.name}>
        {name}
      </ThemedText>
      {cells.map((cell, i) => (
        <ThemedText
          key={i}
          type={bold ? 'smallBold' : 'small'}
          themeColor={header ? 'onSurfaceVariant' : undefined}
          accessibilityLabel={cell.label}
          style={[styles.num, cell.wide && styles.wideNum]}>
          {cell.text}
        </ThemedText>
      ))}
    </View>
  );
}

/** Scrolls sideways inside the table only when the columns do not fit; the page never does. */
function TableFrame({ children, testID }: { children: ReactNode; testID: string }) {
  const [viewWidth, setViewWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  // Only when the columns do not fit does the table scroll, and only then is the cue shown.
  const overflows = viewWidth > 0 && contentWidth > viewWidth + 1;
  return (
    <View style={styles.tableWithNote}>
      <ScrollView
        horizontal
        testID={testID}
        showsHorizontalScrollIndicator={false}
        onLayout={(e) => setViewWidth(e.nativeEvent.layout.width)}
        onContentSizeChange={(w) => setContentWidth(w)}
        contentContainerStyle={styles.frame}>
        <View style={styles.table}>{children}</View>
      </ScrollView>
      {overflows ? (
        <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.scrollCue}>
          Scroll for more →
        </ThemedText>
      ) : null}
    </View>
  );
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function BattingTable({
  lines,
  totals,
}: {
  lines: readonly BattingLine[];
  totals: BattingTotals | null;
}) {
  if (lines.length === 0 || totals === null) {
    return (
      <ThemedText themeColor="onSurfaceVariant" type="small">
        No at-bats yet.
      </ThemedText>
    );
  }
  return (
    <TableFrame testID="batting-table">
      <TableRow
        header
        name="Batter"
        cells={[
          { text: 'AB', label: 'At-bats' },
          { text: 'H', label: 'Hits' },
          { text: 'RBI', label: 'Runs batted in' },
          { text: 'BB', label: 'Walks' },
          { text: 'K', label: 'Strikeouts' },
        ]}
      />
      {lines.map((line) => (
        <TableRow
          key={line.playerId}
          name={playerLabel(line, line.order)}
          accessibilityLabel={`${playerLabel(line, line.order)}: ${plural(line.ab, 'at-bat')}, ${plural(line.h, 'hit')}, ${plural(line.rbi, 'RBI', 'RBI')}, ${plural(line.bb, 'walk')}, ${plural(line.k, 'strikeout')}`}
          cells={[
            { text: String(line.ab) },
            { text: String(line.h) },
            { text: String(line.rbi) },
            { text: String(line.bb) },
            { text: String(line.k) },
          ]}
        />
      ))}
      <TableRow
        total
        name="Totals"
        cells={[
          { text: String(totals.ab) },
          { text: String(totals.h) },
          { text: String(totals.rbi) },
          { text: String(totals.bb) },
          { text: String(totals.k) },
        ]}
      />
    </TableFrame>
  );
}

export function PitchingTable({ lines }: { lines: readonly PitchingLine[] }) {
  if (lines.length === 0) {
    return (
      <ThemedText themeColor="onSurfaceVariant" type="small">
        No pitching yet.
      </ThemedText>
    );
  }
  return (
    <View style={styles.tableWithNote}>
      <TableFrame testID="pitching-table">
        <TableRow
          header
          name="Pitcher"
          cells={[
            { text: 'IP', label: 'Innings pitched', wide: true },
            { text: 'H', label: 'Hits' },
            { text: 'R', label: 'Runs' },
            { text: 'ER*', label: 'Earned runs, approximate' },
            { text: 'BB', label: 'Walks' },
            { text: 'K', label: 'Strikeouts' },
            { text: 'P', label: 'Pitches', wide: true },
          ]}
        />
        {lines.map((line) => (
          <TableRow
            key={line.playerId}
            name={playerLabel(line)}
            accessibilityLabel={`${playerLabel(line)}: ${formatInnings(line.outs)} innings, ${plural(line.h, 'hit')}, ${plural(line.r, 'run')}, ${plural(line.er, 'earned run')} approximately, ${plural(line.bb, 'walk')}, ${plural(line.k, 'strikeout')}, ${plural(line.pitches, 'pitch', 'pitches')}`}
            cells={[
              { text: formatInnings(line.outs), wide: true },
              { text: String(line.h) },
              { text: String(line.r) },
              { text: String(line.er) },
              { text: String(line.bb) },
              { text: String(line.k) },
              { text: String(line.pitches), wide: true },
            ]}
          />
        ))}
      </TableFrame>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        * ER (approx.): earned runs are estimated and can differ from official scoring. P is pitches thrown.
      </ThemedText>
    </View>
  );
}

const NOTE_WORDS = {
  sb: 'Stolen bases',
  cs: 'Caught stealing',
  wp: 'Wild pitches',
  bk: 'Balks',
} as const;

/**
 * Stolen bases, times caught, wild pitches and balks of one team, as short lines under its tables
 * (the tables themselves stay as narrow as before). A line shows only when somebody earned it.
 */
export function BaserunningNotes({
  batting,
  pitching,
}: {
  batting: readonly BattingLine[];
  pitching: readonly PitchingLine[];
}) {
  const notes = baserunningNotes([...batting, ...pitching]);
  const shown = (['sb', 'cs', 'wp', 'bk'] as const).filter((key) => notes[key] !== null);
  if (shown.length === 0) return null;
  return (
    <View style={styles.notes}>
      {shown.map((key) => (
        <ThemedText
          key={key}
          type="small"
          themeColor="onSurfaceVariant"
          accessibilityLabel={notes[key]!.replace(/^[A-Z]{2}/, NOTE_WORDS[key])}>
          {notes[key]}
        </ThemedText>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  notes: { gap: 2 },
  frame: { minWidth: '100%' },
  table: { flex: 1, minWidth: '100%' },
  tableWithNote: { gap: Spacing.xs },
  scrollCue: { textAlign: 'right' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 36,
    paddingVertical: Spacing.xs,
  },
  name: { flex: 1, minWidth: NAME_MIN_WIDTH, paddingRight: Spacing.sm },
  num: { width: NUM_WIDTH, textAlign: 'right', fontVariant: ['tabular-nums'] },
  wideNum: { width: WIDE_NUM_WIDTH },
});
