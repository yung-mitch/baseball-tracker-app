import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';
import { ordinal, type LineupSpot, type PlayerInfo } from '@/lib/game-state';

/** "#4 Hal Hitter": jersey first, as the scorebook names people. */
export function scorebookName(player: PlayerInfo | undefined): string {
  const name = player?.name ?? 'Unknown player';
  return player?.jersey ? `#${player.jersey} ${name}` : name;
}

/**
 * The at-bat card: the batter large under "At bat · 4th", with a clay strip, then "On deck" and
 * "In the hole" on one line. Null entries are skipped.
 */
export function BattingOrderList({
  batter,
  onDeck,
  inHole,
  players,
}: {
  batter: LineupSpot | null;
  onDeck: LineupSpot | null;
  inHole: LineupSpot | null;
  players: ReadonlyMap<string, PlayerInfo>;
}) {
  const theme = useTheme();
  const { cardBorderWidth } = useElevation();
  const label = (title: string, spot: LineupSpot) => {
    const player = players.get(spot.player_id);
    const name = player?.name ?? 'Unknown player';
    return `${title}: ${spot.batting_order}, ${name}${player?.jersey ? `, jersey ${player.jersey}` : ''}`;
  };
  const later = [
    { key: 'deck', title: 'On deck', spot: onDeck },
    { key: 'hole', title: 'In the hole', spot: inHole },
  ].flatMap((row) => (row.spot ? [{ ...row, spot: row.spot }] : []));

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.surfaceContainerLowest, borderColor: theme.chalkLine, borderWidth: cardBorderWidth },
      ]}>
      {batter ? (
        <View
          testID="batting-now"
          accessible
          accessibilityLabel={label('Now', batter)}
          style={[styles.now, { borderLeftColor: theme.secondary }]}>
          <ThemedText type="labelSm" themeColor="secondary">
            {`At bat · ${ordinal(batter.batting_order)}`}
          </ThemedText>
          <ThemedText type="headlineMd" numberOfLines={1} style={styles.batter}>
            {scorebookName(players.get(batter.player_id))}
          </ThemedText>
        </View>
      ) : null}
      {later.length > 0 ? (
        <View style={[styles.later, batter && { borderTopColor: theme.chalkLine, borderTopWidth: 1 }]}>
          {later.map(({ key, title, spot }) => (
            <View key={key} testID={`batting-${key}`} accessible accessibilityLabel={label(title, spot)} style={styles.next}>
              <ThemedText type="labelSm" themeColor="onSurfaceVariant">
                {title}
              </ThemedText>
              <ThemedText type="small" themeColor="onSurfaceVariant" numberOfLines={1} style={styles.flexShrink}>
                {`${spot.batting_order}. ${scorebookName(players.get(spot.player_id))}`}
              </ThemedText>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Radius.default, overflow: 'hidden' },
  now: { borderLeftWidth: 3, paddingHorizontal: Spacing.md, paddingVertical: 12, gap: 2 },
  batter: { fontSize: 20, lineHeight: 26 },
  later: { paddingLeft: Spacing.md + 3, paddingRight: Spacing.md, paddingVertical: Spacing.sm, gap: Spacing.xs },
  next: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.sm },
  flexShrink: { flexShrink: 1 },
});
