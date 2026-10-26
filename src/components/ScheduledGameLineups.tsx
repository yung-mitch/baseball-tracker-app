import { useRouter, type Href } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, PrimaryButton, SecondaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLineupSlots, useStartScheduledGame, type GameTeams } from '@/lib/game-api';
import { startGameErrorMessage } from '@/lib/lineup';
import { lineupStatus, type LineupStatus } from '@/lib/lineup-candidates';
import { usePermissions } from '@/lib/permissions';

const STATUS_TEXT: Record<LineupStatus, string> = {
  none: 'No lineup yet',
  invalid: 'Lineup incomplete',
  ready: 'Lineup set',
};

/**
 * A scheduled game's lineups on its overview: each team's lineup status for everyone, "Edit
 * lineup" for whoever `canEditLineup` allows (a team's own staff, the scorer team's staff and
 * league staff: the mirror of `save_lineup`), and "Start game" for the scorer
 * (`canScoreGame`), enabled once both lineups pass the `lineup.ts` rules. Render it only for a
 * `scheduled` game; the database refuses anything else anyway.
 */
export function ScheduledGameLineups({ gameId, game }: { gameId: string; game: GameTeams }) {
  const router = useRouter();
  const theme = useTheme();
  const { canEditLineup, canScoreGame } = usePermissions();
  const lineups = useLineupSlots(gameId);
  const start = useStartScheduledGame(gameId);

  if (lineups.isPending) return <ActivityIndicator accessibilityLabel="Loading" />;
  if (!lineups.data) {
    return (
      <View style={styles.block}>
        <ErrorText>{"Couldn't load the lineups."}</ErrorText>
        <SecondaryButton label="Try again" onPress={() => void lineups.refetch()} />
      </View>
    );
  }

  const sides = [
    { teamId: game.awayTeamId, name: game.awayName, side: 'away' },
    { teamId: game.homeTeamId, name: game.homeName, side: 'home' },
  ].map((s) => ({ ...s, status: lineupStatus(lineups.data[s.teamId]) }));
  const bothReady = sides.every((s) => s.status === 'ready');
  const canStart = canScoreGame(game);

  return (
    <View style={[styles.block, styles.card, { backgroundColor: theme.backgroundElement }]}>
      <ThemedText type="smallBold">Lineups</ThemedText>
      {sides.map((s) => (
        <View key={s.teamId} style={styles.row}>
          <ThemedText>
            {s.name} ({s.side}): {STATUS_TEXT[s.status]}
          </ThemedText>
          {canEditLineup(game, s.teamId) ? (
            <SecondaryButton
              label="Edit lineup"
              accessibilityLabel={`Edit ${s.name} lineup`}
              onPress={() => router.push(`/game/${gameId}/lineup?teamId=${s.teamId}` as Href)}
            />
          ) : null}
        </View>
      ))}
      {canStart ? (
        <>
          {!bothReady ? (
            <ThemedText type="small" themeColor="textSecondary">
              Both lineups need to be set before the game can start.
            </ThemedText>
          ) : null}
          {start.isError ? <ErrorText>{startGameErrorMessage(start.error)}</ErrorText> : null}
          <PrimaryButton
            label="Start game"
            disabled={!bothReady}
            loading={start.isPending}
            onPress={() => {
              if (bothReady && !start.isPending) start.mutate();
            }}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.two, alignSelf: 'stretch' },
  card: { borderRadius: Spacing.two, padding: Spacing.three },
  row: { gap: Spacing.one },
});
