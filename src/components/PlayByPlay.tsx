import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { EmptyState, ErrorText, LoadingState } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { usePlayByPlay, type PlayerMap } from '@/lib/game-api';
import { formatHalfInning } from '@/lib/game-state';
import { describePlay, groupPlays } from '@/lib/play-by-play';

const UNKNOWN_PLAYER = 'Unknown player';

/** The game's play-by-play, grouped by half inning with the newest first. Read-only. */
export function PlayByPlay({ gameId, players }: { gameId: string; players: PlayerMap }) {
  const feed = usePlayByPlay(gameId);
  const name = (id: string | null) => (id ? players.get(id)?.name : undefined) ?? UNKNOWN_PLAYER;

  let body;
  if (feed.isPending) {
    body = <LoadingState />;
  } else if (feed.isError && !feed.data) {
    body = (
      <ErrorText>
        {friendlyLoadError(feed.error, "Couldn't load the play-by-play. Pull down to try again.")}
      </ErrorText>
    );
  } else if (!feed.data || feed.data.length === 0) {
    body = <EmptyState title="No plays yet" body="Plays appear here as they are scored." />;
  } else {
    body = groupPlays(feed.data).map((group) => (
      <View key={group.key} style={styles.group}>
        <ThemedText type="smallBold" themeColor="onSurfaceVariant" accessibilityRole="header">
          {group.inning !== null && group.half !== null
            ? formatHalfInning(group.inning, group.half)
            : 'Game'}
        </ThemedText>
        {group.rows.map((row) => (
          <ThemedText key={row.event_id} type="small">
            {describePlay(row, name)}
          </ThemedText>
        ))}
      </View>
    ));
  }

  return (
    <View style={styles.section} testID="play-by-play">
      <ThemedText type="subtitle" accessibilityRole="header">
        Play-by-play
      </ThemedText>
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.sm },
  group: { gap: Spacing.xs },
});
