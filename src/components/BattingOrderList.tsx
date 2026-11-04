import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';
import { ordinal, type LineupSpot, type PlayerInfo } from '@/lib/game-state';

/**
 * "#4 Hal Hitter": jersey first, as the scorebook names people. A light player's name already
 * carries the jersey ("Jake #7"), so it is shown as it is.
 */
export function scorebookName(player: PlayerInfo | undefined): string {
  const name = player?.name ?? 'Unknown player';
  return player?.jersey && !player.light ? `#${player.jersey} ${name}` : name;
}

/** A small secondary text button, for the optional naming controls of a name-only side. */
export function TextAction({
  label,
  accessibilityLabel,
  onPress,
  disabled,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
      onPress={onPress}
      style={styles.action}>
      <ThemedText type="labelSm" style={{ color: theme.secondary, textDecorationLine: 'underline' }}>
        {label}
      </ThemedText>
    </Pressable>
  );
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
  onName,
  onAddBatter,
  addDisabled,
}: {
  batter: LineupSpot | null;
  onDeck: LineupSpot | null;
  inHole: LineupSpot | null;
  players: ReadonlyMap<string, PlayerInfo>;
  /** Set for a scorer on a name-only team: a small "Name" on each row opens the naming sheet. */
  onName?: (slot: number) => void;
  /** Set for a scorer on a name-only team: "Add batter" at the end of the order. */
  onAddBatter?: () => void;
  /** An add is in flight: no second tap. */
  addDisabled?: boolean;
}) {
  const theme = useTheme();
  const { cardBorderWidth } = useElevation();
  const label = (title: string, spot: LineupSpot) => {
    const player = players.get(spot.player_id);
    const name = player?.name ?? 'Unknown player';
    const jersey = player?.jersey && !player.light ? `, jersey ${player.jersey}` : '';
    return `${title}: ${spot.batting_order}, ${name}${jersey}`;
  };
  const nameAction = (spot: LineupSpot) =>
    onName ? (
      <TextAction
        label="Name"
        accessibilityLabel={`Name batter ${spot.batting_order}`}
        onPress={() => onName(spot.batting_order)}
      />
    ) : null;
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
          <View style={styles.line}>
            <ThemedText type="headlineMd" numberOfLines={1} style={[styles.batter, styles.flexShrink]}>
              {scorebookName(players.get(batter.player_id))}
            </ThemedText>
            {nameAction(batter)}
          </View>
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
              {nameAction(spot)}
            </View>
          ))}
        </View>
      ) : null}
      {onAddBatter ? (
        <View style={[styles.add, { borderTopColor: theme.chalkLine }]}>
          <TextAction label="Add batter" accessibilityLabel="Add batter" disabled={addDisabled} onPress={onAddBatter} />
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
  line: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: Spacing.sm },
  action: { minHeight: 24, justifyContent: 'center' },
  add: { borderTopWidth: 1, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, alignItems: 'flex-start' },
});
