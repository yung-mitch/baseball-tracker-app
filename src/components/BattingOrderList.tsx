import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { LineupSpot, PlayerInfo } from '@/lib/game-state';

/** "Now / On deck / In the hole" with batting order, name and jersey. Null entries are skipped. */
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
  const rows = [
    { key: 'now', label: 'Now', spot: batter },
    { key: 'deck', label: 'On deck', spot: onDeck },
    { key: 'hole', label: 'In the hole', spot: inHole },
  ].flatMap((row) => (row.spot ? [{ ...row, spot: row.spot }] : []));

  return (
    <View style={styles.list}>
      {rows.map(({ key, label, spot }) => {
        const player = players.get(spot.player_id);
        const name = player?.name ?? 'Unknown player';
        const jersey = player?.jersey ? ` #${player.jersey}` : '';
        return (
          <View
            key={key}
            testID={`batting-${key}`}
            accessible
            accessibilityLabel={`${label}: ${spot.batting_order}, ${name}${player?.jersey ? `, jersey ${player.jersey}` : ''}`}
            style={[styles.row, { backgroundColor: theme.backgroundElement }]}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.label}>
              {label}
            </ThemedText>
            <ThemedText style={styles.name} numberOfLines={1}>
              {spot.batting_order}. {name}
              {jersey}
            </ThemedText>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.one },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  label: { width: 84 },
  name: { flex: 1, fontWeight: '600' },
});
