import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { TeamBadge, type BadgeTeam } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { FontFamily, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { GameState, Half, LinescoreEntry } from '@/lib/game-state';
import { defaultAbbreviation } from '@/lib/team';

const MIN_INNINGS = 6;
const NAME_WIDTH = 56;
const CELL_WIDTH = 28;
const TOTAL_WIDTH = 32;

export type ScoreboardProps = {
  linescore: readonly LinescoreEntry[];
  /** Only the current position and the totals are read from the game state. */
  state: Pick<GameState, 'inning' | 'half' | 'score'>;
  /** Each team's name, with its badge (abbreviation and colour). */
  away: BadgeTeam;
  home: BadgeTeam;
  /** The inning, bases, count and outs, drawn to the right of the score (the overview's). */
  situation?: ReactNode;
};

/**
 * The game's score card (D-84): a pine card with each team and its runs in large figures, the
 * situation beside them when given, and the line score under a chalk rule. Away row, then Home
 * row; innings 1..max(6, current) and an R total. The team abbreviations (left) and the R totals
 * (right) stay put; only the innings scroll sideways between them, so the score is visible at any
 * width.
 */
export function Scoreboard({ linescore, state, away, home, situation }: ScoreboardProps) {
  const theme = useTheme();
  const ink = theme.onPrimaryFill;
  const muted = theme.primaryFixed;
  const lastInning = Math.max(MIN_INNINGS, state.inning ?? 0, ...linescore.map((l) => l.inning));
  const innings = Array.from({ length: lastInning }, (_, i) => i + 1);

  const runsFor = (inning: number, half: Half): number | null =>
    linescore.find((l) => l.inning === inning && l.half === half)?.runs ?? null;

  const rows = [
    { key: 'away', team: away, name: away.name, half: 'top', total: state.score.away },
    { key: 'home', team: home, name: home.name, half: 'bottom', total: state.score.home },
  ] as const;
  const short = (team: BadgeTeam) => team.abbreviation || defaultAbbreviation(team.name) || team.name;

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
        style={[styles.cell, current && { borderColor: ink }]}>
        <ThemedText
          type="bodySm"
          style={[styles.figure, { color: current ? ink : muted }, current && styles.bold]}>
          {runs === null ? '' : String(runs)}
        </ThemedText>
      </View>
    );
  };

  return (
    <View
      accessibilityLabel="Scoreboard"
      style={[styles.card, { backgroundColor: theme.primaryContainer }]}>
      <View style={styles.top}>
        <View style={styles.scores}>
          {rows.map((row) => (
            <View
              key={row.key}
              accessible
              accessibilityLabel={`${row.name} ${row.total}`}
              style={styles.scoreRow}>
              <TeamBadge team={row.team} />
              <ThemedText
                type="headlineSm"
                numberOfLines={1}
                style={[styles.teamName, { color: ink }]}>
                {row.name}
              </ThemedText>
              <ThemedText style={[styles.bigScore, { color: ink }]}>{String(row.total)}</ThemedText>
            </View>
          ))}
        </View>
        {situation ? (
          <View style={[styles.situation, { borderLeftColor: theme.dividerOnPrimaryFill }]}>
            {situation}
          </View>
        ) : null}
      </View>

      <View style={[styles.line, { borderTopColor: theme.dividerOnPrimaryFill }]}>
        <View testID="scoreboard-names" style={styles.names}>
          <View style={styles.row} />
          {rows.map((row) => (
            <View key={row.key} style={styles.row}>
              <ThemedText type="labelSm" numberOfLines={1} style={{ color: muted }}>
                {short(row.team)}
              </ThemedText>
            </View>
          ))}
        </View>
        <ScrollView
          horizontal
          testID="scoreboard-innings"
          showsHorizontalScrollIndicator={false}
          style={styles.innings}>
          <View>
            <View style={styles.row}>
              {innings.map((inning) => (
                <View key={inning} style={styles.cell}>
                  <ThemedText type="bodySm" style={[styles.figure, { color: muted }]}>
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
          <View style={styles.row}>
            <ThemedText type="labelSm" style={[styles.figure, { color: muted }]}>
              R
            </ThemedText>
          </View>
          {rows.map((row) => (
            <View
              key={row.key}
              testID={`total-${row.key}`}
              accessible
              accessibilityLabel={`${row.name} total runs: ${row.total}`}
              style={styles.row}>
              <ThemedText type="bodySm" style={[styles.figure, styles.bold, { color: ink }]}>
                {String(row.total)}
              </ThemedText>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Radius.lg, padding: Spacing.md, gap: 12 },
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  scores: { flex: 1, minWidth: 0, gap: Spacing.xs },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  teamName: { flex: 1, minWidth: 0, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.7 },
  bigScore: {
    fontFamily: FontFamily.display,
    fontWeight: '800',
    fontSize: 36,
    lineHeight: 40,
    fontVariant: ['tabular-nums'],
  },
  situation: {
    width: 120,
    alignItems: 'center',
    gap: Spacing.sm,
    paddingLeft: Spacing.md,
    borderLeftWidth: 1,
  },
  line: { flexDirection: 'row', borderTopWidth: 1, paddingTop: Spacing.sm },
  names: { width: NAME_WIDTH },
  innings: { flex: 1 },
  totals: { width: TOTAL_WIDTH },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 22 },
  cell: {
    width: CELL_WIDTH,
    height: 22,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  figure: { textAlign: 'center', fontVariant: ['tabular-nums'] },
  bold: { fontWeight: '700' },
});
