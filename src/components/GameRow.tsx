import { Pressable, StyleSheet, View } from 'react-native';

import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { groupedRowFrame, StatusPill } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';
import { STATUS_LABELS, type GameListItem } from '@/lib/games-api';
import { fromUtcIso, timeLabel, UNSCHEDULED_TITLE } from '@/lib/schedule';

/** A row's fixed height, so the list scrolls and jumps evenly (D-82). */
export const ROW_HEIGHT = 84;

/** The status as a pill: the word carries the state; a live game is also filled clay. */
function StatusChip({ status }: { status: string }) {
  return <StatusPill label={STATUS_LABELS[status] ?? status} tone={status === 'in_progress' ? 'live' : 'neutral'} />;
}

/** One side: a small crest and the team name. */
function TeamLine({ team, name }: { team: GameListItem['homeTeam']; name: string }) {
  return (
    <View style={styles.teamLine}>
      <TeamBadge team={team} size="xs" />
      <ThemedText type="smallBold" style={styles.flexShrink} numberOfLines={1}>
        {name}
      </ThemedText>
    </View>
  );
}

/**
 * One game, as a compact row of a grouped list: the time (hour over AM/PM) on the left, both teams
 * with the venue under them, the status pill on the right. With `timeZone` null (this device can't
 * use the league's zone) it shows no time. Shared by the Games list and the season calendar's day list.
 */
export function GameRow({
  game,
  timeZone,
  onPress,
  first,
  last,
  live,
}: {
  game: GameListItem;
  timeZone: string | null;
  onPress: () => void;
  first: boolean;
  last: boolean;
  live: boolean;
}) {
  const theme = useTheme();
  const { cardBorderWidth } = useElevation();
  const status = STATUS_LABELS[game.status] ?? game.status;
  const time = game.scheduledAt && timeZone ? timeLabel(fromUtcIso(game.scheduledAt, timeZone).time) : null;
  const [clock, meridiem] = time ? time.split(' ') : [null, null];
  const when = time ?? (game.scheduledAt ? null : UNSCHEDULED_TITLE);
  const label = [`${game.awayName} at ${game.homeName}`, status, when, game.venue].filter(Boolean).join(', ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        groupedRowFrame(theme, cardBorderWidth, { first, last, accent: live, pressed }),
      ]}>
      <View style={styles.when}>
        {clock ? (
          <>
            <ThemedText type="headlineSm" style={styles.clock}>
              {clock}
            </ThemedText>
            <ThemedText type="labelSm" themeColor="onSurfaceVariant">
              {meridiem}
            </ThemedText>
          </>
        ) : (
          <ThemedText type="labelSm" themeColor="onSurfaceVariant">
            {game.scheduledAt ? '—' : 'TBD'}
          </ThemedText>
        )}
      </View>
      <View style={styles.matchup}>
        <TeamLine team={game.awayTeam} name={game.awayName} />
        <TeamLine team={game.homeTeam} name={game.homeName} />
        <ThemedText type="bodySm" themeColor="onSurfaceVariant" numberOfLines={1}>
          {game.venue ?? ' '}
        </ThemedText>
      </View>
      <StatusChip status={game.status} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flexShrink: { flexShrink: 1 },
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: Spacing.md,
    overflow: 'hidden',
  },
  when: { width: 52, gap: 2 },
  clock: { fontWeight: '700', fontSize: 16, lineHeight: 20, fontVariant: ['tabular-nums'] },
  matchup: { flex: 1, minWidth: 0, gap: 2 },
  teamLine: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
});
