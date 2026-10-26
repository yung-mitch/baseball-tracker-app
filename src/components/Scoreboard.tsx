import { ScrollView, StyleSheet, View } from 'react-native';

import { TeamBadge, type BadgeTeam } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { GameState, Half, LinescoreEntry } from '@/lib/game-state';

const MIN_INNINGS = 6;
const NAME_WIDTH = 128;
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

/** Away row, then Home row, each with its team badge; innings 1..max(6, current) and an R total. */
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

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel="Scoreboard"
      contentContainerStyle={styles.scroll}>
      <View style={[styles.table, { backgroundColor: theme.backgroundElement }]}>
        <View style={styles.row}>
          <View style={styles.name} />
          {innings.map((inning) => (
            <View key={inning} style={styles.cell}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.centered}>
                {inning}
              </ThemedText>
            </View>
          ))}
          <View style={styles.total}>
            <ThemedText type="smallBold" themeColor="textSecondary" style={styles.centered}>
              R
            </ThemedText>
          </View>
        </View>
        {rows.map((row) => (
          <View key={row.key} style={styles.row}>
            <View style={[styles.name, styles.team]}>
              <TeamBadge team={row.team} />
              <ThemedText type="smallBold" numberOfLines={1} style={styles.teamName}>
                {row.name}
              </ThemedText>
            </View>
            {innings.map((inning) => {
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
                      backgroundColor: theme.backgroundSelected,
                      borderColor: theme.accent,
                      borderWidth: 2,
                    },
                  ]}>
                  <ThemedText style={styles.centered}>{runs === null ? '' : String(runs)}</ThemedText>
                </View>
              );
            })}
            <View
              testID={`total-${row.key}`}
              accessible
              accessibilityLabel={`${row.name} total runs: ${row.total}`}
              style={styles.total}>
              <ThemedText type="smallBold" style={styles.centered}>
                {String(row.total)}
              </ThemedText>
            </View>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1 },
  table: { borderRadius: Spacing.two, padding: Spacing.two, gap: Spacing.one },
  row: { flexDirection: 'row', alignItems: 'center' },
  name: { width: NAME_WIDTH, paddingRight: Spacing.two },
  team: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one },
  teamName: { flexShrink: 1 },
  cell: {
    width: CELL_WIDTH,
    height: CELL_WIDTH,
    borderRadius: Spacing.one,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  total: { width: TOTAL_WIDTH, alignItems: 'center', justifyContent: 'center' },
  centered: { textAlign: 'center' },
});
