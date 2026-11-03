import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Card, EmptyState, ErrorText, LoadingState, SectionLabel } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { usePlayByPlay, type PlayerMap } from '@/lib/game-api';
import { formatHalfInning } from '@/lib/game-state';
import { describePlay, groupPlays } from '@/lib/play-by-play';

const UNKNOWN_PLAYER = 'Unknown player';

/**
 * The game's play-by-play, grouped by half inning with the newest first. Read-only. With `recent`
 * it opens as the last few plays ("Last plays") and a "See all" button shows the whole feed.
 */
export function PlayByPlay({ gameId, players, recent }: { gameId: string; players: PlayerMap; recent?: number }) {
  const theme = useTheme();
  const feed = usePlayByPlay(gameId);
  const [all, setAll] = useState(recent === undefined);
  const name = (id: string | null) => (id ? players.get(id)?.name : undefined) ?? UNKNOWN_PLAYER;

  const groups = feed.data ? groupPlays(feed.data) : [];
  const total = groups.reduce((n, g) => n + g.rows.length, 0);
  const collapsible = recent !== undefined && total > recent;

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
  } else if (!all && recent !== undefined) {
    const rows = groups.flatMap((g) => g.rows).slice(0, recent);
    body = (
      <Card>
        {rows.map((row, i) => (
          <View
            key={row.event_id}
            style={[styles.line, i < rows.length - 1 && { borderBottomWidth: 1, borderBottomColor: theme.chalkLine }]}>
            <ThemedText type="small">{describePlay(row, name)}</ThemedText>
          </View>
        ))}
      </Card>
    );
  } else {
    body = groups.map((group) => (
      <View key={group.key} style={styles.group}>
        <ThemedText type="labelSm" themeColor="onSurfaceVariant" accessibilityRole="header">
          {group.inning !== null && group.half !== null
            ? formatHalfInning(group.inning, group.half)
            : 'Game'}
        </ThemedText>
        <Card>
          {group.rows.map((row, i) => (
            <View
              key={row.event_id}
              style={[
                styles.line,
                i < group.rows.length - 1 && { borderBottomWidth: 1, borderBottomColor: theme.chalkLine },
              ]}>
              <ThemedText type="small">{describePlay(row, name)}</ThemedText>
            </View>
          ))}
        </Card>
      </View>
    ));
  }

  return (
    <View style={styles.section} testID="play-by-play">
      <View style={styles.head}>
        {all ? (
          <ThemedText type="headlineSm" accessibilityRole="header" style={styles.flex}>
            Play-by-play
          </ThemedText>
        ) : (
          <View style={styles.flex} accessible accessibilityRole="header">
            <SectionLabel>Last plays</SectionLabel>
          </View>
        )}
        {collapsible ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={all ? 'Show the last plays only' : 'See all plays'}
            hitSlop={8}
            onPress={() => setAll((open) => !open)}
            style={styles.toggle}>
            <ThemedText type="labelLg" style={{ color: theme.primary, fontWeight: '700' }}>
              {all ? 'Show less' : 'See all'}
            </ThemedText>
          </Pressable>
        ) : null}
      </View>
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, minHeight: 32 },
  flex: { flex: 1 },
  toggle: { minHeight: 32, justifyContent: 'center' },
  group: { gap: Spacing.xs },
  line: { paddingHorizontal: Spacing.md, paddingVertical: 10 },
});
