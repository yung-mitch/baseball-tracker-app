import { ScrollView, StyleSheet, View } from 'react-native';

import { TeamBadge, type BadgeTeam } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { GameState, Half, LinescoreEntry } from '@/lib/game-state';

const MIN_INNINGS = 6;
const NAME_WIDTH = 112;
const CELL_WIDTH = 32;
const TOTAL_WIDTH = 40;

export type ScoreboardProps = {
  linescore: readonly LinescoreEntry[];
  /** Only the current position and the totals are read from the game state. */
  state: Pick<GameState, 'inning' | 'half' | 'score'>;
  /** Each team's name, with its badge (abbreviation and colour). */
  away: BadgeTeam;
  home: BadgeTeam;
};

/**
 * Away row, then Home row, each with its team badge; innings 1..max(6, current) and an R total.
 * The team names (left) and the R totals (right) stay put; only the innings scroll sideways
 * between them, so the score is visible at any width.
 */
export function Scoreboard({ linescore, state, away, home }: ScoreboardProps) {
  const theme = useTheme();
  const lastInning = Math.max(MIN_INNINGS, state.inning ?? 0, ...linescore.map((l) => l.inning));
  const innings = Array.from({ length: lastInning }, (_, i) => i + 1);

  const runsFor = (inning: number, half: Half): number | null =>
    linescore.find((l) => l.inning === inning && l.half === half)?.runs ?? null;

  const rows = [
    { key: 'away', team: away, name: away.name, half: 'top', total: state.score.away },
    { key: 'home', team: home, name: home.name, half: 'bottom', total: state.score.home },
  ] as const;

  const inningCell = (row: (typeof rows)[number], inning: number) => {
    const runs = runsFor(inning, row.half);
    const current = state.inning === inning && state.half === row.half;
    return (
      <View
        key={inning}
        testID={`cell-${row.key}-${inning}`}
        accessible
        accessibilityLabel={
          runs === null
            ? `${row.name}, inning ${inning}: not played`
            : `${row.name}, inning ${inning}: ${runs} ${runs === 1 ? 'run' : 'runs'}${current ? ', current' : ''}`
        }
        accessibilityState={{ selected: current }}
        style={[
          styles.cell,
          current && {
            backgroundColor: theme.surfaceContainerHighest,
            borderColor: theme.primaryContainer,
            borderWidth: 2,
          },
        ]}>
        <ThemedText style={styles.centered}>{runs === null ? '' : String(runs)}</ThemedText>
      </View>
    );
  };

  return (
    <View
      accessibilityLabel="Scoreboard"
      style={[styles.table, { backgroundColor: theme.surfaceContainer }]}>
      <View testID="scoreboard-names" style={styles.names}>
        <View style={styles.row} />
        {rows.map((row) => (
          <View key={row.key} style={[styles.row, styles.team]}>
            <TeamBadge team={row.team} />
            <ThemedText type="smallBold" numberOfLines={1} style={styles.teamName}>
              {row.name}
            </ThemedText>
          </View>
        ))}
      </View>
      <ScrollView
        horizontal
        testID="scoreboard-innings"
        showsHorizontalScrollIndicator={false}
        style={styles.innings}>
        <View style={styles.inningsBody}>
          <View style={styles.row}>
            {innings.map((inning) => (
              <View key={inning} style={styles.cell}>
                <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.centered}>
                  {inning}
                </ThemedText>
              </View>
            ))}
          </View>
          {rows.map((row) => (
            <View key={row.key} style={styles.row}>
              {innings.map((inning) => inningCell(row, inning))}
            </View>
          ))}
        </View>
      </ScrollView>
      <View testID="scoreboard-totals" style={styles.totals}>
        <View style={[styles.row, styles.total]}>
          <ThemedText type="smallBold" themeColor="onSurfaceVariant" style={styles.centered}>
            R
          </ThemedText>
        </View>
        {rows.map((row) => (
          <View
            key={row.key}
            testID={`total-${row.key}`}
            accessible
            accessibilityLabel={`${row.name} total runs: ${row.total}`}
            style={[styles.row, styles.total]}>
            <ThemedText type="smallBold" style={styles.centered}>
              {String(row.total)}
            </ThemedText>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  table: { flexDirection: 'row', borderRadius: Spacing.sm, padding: Spacing.sm },
  names: { width: NAME_WIDTH, gap: Spacing.xs, paddingRight: Spacing.sm },
  innings: { flex: 1 },
  inningsBody: { gap: Spacing.xs },
  totals: { width: TOTAL_WIDTH, gap: Spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', height: CELL_WIDTH },
  team: { gap: Spacing.xs },
  teamName: { flexShrink: 1 },
  cell: {
    width: CELL_WIDTH,
    height: CELL_WIDTH,
    borderRadius: Spacing.xs,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  total: { justifyContent: 'center' },
  centered: { textAlign: 'center' },
});
