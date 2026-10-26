import { useRouter, type Href } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, PrimaryButton, SecondaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { confirmAction } from '@/lib/confirm';
import { useLineupSlots, useStartScheduledGame, type GameTeams } from '@/lib/game-api';
import { startGameErrorMessage, type LineupSlot } from '@/lib/lineup';
import {
  draftFromSlots,
  eligiblePlayerIds,
  lineupCandidates,
  lineupStatus,
  type LineupStatus,
} from '@/lib/lineup-candidates';
import { usePermissions } from '@/lib/permissions';
import { usePlayers } from '@/lib/roster-api';

const STATUS_TEXT: Record<LineupStatus, string> = {
  none: 'No lineup yet',
  stale: 'Lineup needs changes',
  invalid: 'Lineup incomplete',
  ready: 'Lineup set',
};

/** Why a `stale` lineup can't start: how many saved players may no longer play in it. */
function staleText(count: number): string {
  return count === 1
    ? "1 saved player can't play in this game: they left the roster or are in the other lineup."
    : `${count} saved players can't play in this game: they left the roster or are in the other lineup.`;
}

/**
 * A scheduled (or postponed) game's lineups on its overview: each team's lineup status for
 * everyone, checked against the team's roster in the game's season and the other lineup the way
 * `save_lineup` and `start_game` check it, so a lineup saved before a transfer reads "Lineup
 * needs changes". "Edit lineup" is for whoever `canEditLineup` allows (a team's own manager or
 * team admin, and league staff for both: the mirror of `save_lineup`); on a postponed game it is
 * "View lineup", where a saved lineup can only be cleared. "Start game" is for the scorer
 * (`canScoreGame`) on a scheduled game, enabled once both lineups are ready, and asks first: a
 * started game can't go back. The database decides in the end.
 */
export function ScheduledGameLineups({ gameId, game }: { gameId: string; game: GameTeams }) {
  const router = useRouter();
  const theme = useTheme();
  const { canEditLineup, canScoreGame } = usePermissions();
  const lineups = useLineupSlots(gameId);
  // The game's own season: a lineup is checked against the roster it is played with.
  const awayRoster = usePlayers(game.awayTeamId, game.seasonId);
  const homeRoster = usePlayers(game.homeTeamId, game.seasonId);
  const start = useStartScheduledGame(gameId);

  if (lineups.isPending || awayRoster.isPending || homeRoster.isPending) {
    return <ActivityIndicator accessibilityLabel="Loading" />;
  }
  if (!lineups.data || !awayRoster.data || !homeRoster.data) {
    const failed = [lineups, awayRoster, homeRoster].filter((q) => q.isError);
    return (
      <View style={styles.block}>
        <ErrorText>{"Couldn't load the lineups."}</ErrorText>
        <SecondaryButton label="Try again" onPress={() => failed.forEach((q) => void q.refetch())} />
      </View>
    );
  }

  const slots = lineups.data;
  const scheduled = game.status === 'scheduled';
  const sides = [
    { teamId: game.awayTeamId, otherId: game.homeTeamId, name: game.awayName, side: 'away', roster: awayRoster.data },
    { teamId: game.homeTeamId, otherId: game.awayTeamId, name: game.homeName, side: 'home', roster: homeRoster.data },
  ].map((s) => {
    const saved: LineupSlot[] = slots[s.teamId] ?? [];
    const eligible = eligiblePlayerIds(lineupCandidates(s.roster, game.seasonId), slots[s.otherId]);
    return {
      ...s,
      saved,
      status: lineupStatus(saved, eligible),
      stale: draftFromSlots(saved, eligible).dropped,
    };
  });
  const bothReady = sides.every((s) => s.status === 'ready');
  const anyStale = sides.some((s) => s.status === 'stale');
  const canStart = scheduled && canScoreGame(game);

  const onStart = () => {
    if (!bothReady || start.isPending) return;
    confirmAction(
      {
        title: `Start ${game.awayName} at ${game.homeName}?`,
        message: "This can't be undone.",
        confirmLabel: 'Start game',
      },
      () => start.mutate()
    );
  };

  return (
    <View style={[styles.block, styles.card, { backgroundColor: theme.backgroundElement }]}>
      <ThemedText type="smallBold">Lineups</ThemedText>
      {sides.map((s) => (
        <View key={s.teamId} style={styles.row}>
          <ThemedText>
            {s.name} ({s.side}): {STATUS_TEXT[s.status]}
          </ThemedText>
          {s.status === 'stale' ? (
            <ThemedText type="small" themeColor="textSecondary">
              {staleText(s.stale)}
            </ThemedText>
          ) : null}
          {canEditLineup(game, s.teamId) && (scheduled || s.saved.length > 0) ? (
            <SecondaryButton
              label={scheduled ? 'Edit lineup' : 'View lineup'}
              accessibilityLabel={`${scheduled ? 'Edit' : 'View'} ${s.name} lineup`}
              onPress={() => router.push(`/game/${gameId}/lineup?teamId=${s.teamId}` as Href)}
            />
          ) : null}
        </View>
      ))}
      {canStart ? (
        <>
          {!bothReady ? (
            <ThemedText type="small" themeColor="textSecondary">
              {anyStale
                ? 'Fix the lineups that need changes before the game can start.'
                : 'Both lineups need to be set before the game can start.'}
            </ThemedText>
          ) : null}
          {start.isError ? <ErrorText>{startGameErrorMessage(start.error)}</ErrorText> : null}
          <PrimaryButton
            label="Start game"
            disabled={!bothReady}
            loading={start.isPending}
            onPress={onStart}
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
