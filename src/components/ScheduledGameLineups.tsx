import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, PrimaryButton, SecondaryButton, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { confirmAction } from '@/lib/confirm';
import {
  useGamePitcherRest,
  useLineupSlots,
  useStartScheduledGame,
  type GameTeams,
} from '@/lib/game-api';
import { startGameErrorMessage, type LineupSlot } from '@/lib/lineup';
import {
  draftFromSlots,
  eligiblePlayerIds,
  lineupCandidates,
  lineupStatus,
  type LineupStatus,
} from '@/lib/lineup-candidates';
import { usePermissions } from '@/lib/permissions';
import { cleanRestReason, REST_REASON_MESSAGE } from '@/lib/pitch-rules';
import { usePlayers } from '@/lib/roster-api';
import { localDateTitle } from '@/lib/schedule';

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
 * started game can't go back. A starting pitcher who must rest (`game_pitcher_rest`) blocks Start
 * for a scorer who is not league staff, with the date he can pitch; league staff give a reason
 * (1 to 200 characters) and start anyway, and the reason is kept with the game. The database
 * decides in the end.
 */
export function ScheduledGameLineups({ gameId, game }: { gameId: string; game: GameTeams }) {
  const router = useRouter();
  const theme = useTheme();
  const { canEditLineup, canScoreGame, canManageLeague } = usePermissions();
  const lineups = useLineupSlots(gameId);
  // The game's own season: a lineup is checked against the roster it is played with.
  const awayRoster = usePlayers(game.awayTeamId, game.seasonId);
  const homeRoster = usePlayers(game.homeTeamId, game.seasonId);
  const start = useStartScheduledGame(gameId);
  const rest = useGamePitcherRest(gameId);
  const [restReason, setRestReason] = useState('');

  // An archived season's games are frozen: no lineup edits and no start (the database refuses both).
  if (game.seasonArchived) {
    return (
      <View style={[styles.block, styles.card, { backgroundColor: theme.surfaceContainer }]}>
        <ThemedText type="smallBold">Lineups</ThemedText>
        <ThemedText themeColor="onSurfaceVariant">This season is archived.</ThemedText>
      </View>
    );
  }

  // The rosters' queries can be disabled (no active league), and a disabled query with no data is
  // pending forever: only a fetch under way spins.
  if (lineups.isPending || awayRoster.isLoading || homeRoster.isLoading) {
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

  // Each lineup's pitcher (the P slot) who must rest before this game's date.
  const restingStarters = sides.flatMap((s) => {
    const slot = s.saved.find((sl) => sl.fielding_position === 'P');
    const until = slot ? rest.data?.get(slot.player_id) : undefined;
    if (!slot || !until) return [];
    const player = s.roster.find((p) => p.playerId === slot.player_id);
    const name = player ? `${player.firstName} ${player.lastName}` : 'The starting pitcher';
    return [{ key: slot.player_id, name, until }];
  });
  const canOverride = canManageLeague && canStart;
  const reason = cleanRestReason(restReason);
  const blockedByRest = restingStarters.length > 0 && !canOverride;
  const needsReason = restingStarters.length > 0 && canOverride;
  const canPressStart =
    bothReady && !rest.isPending && !blockedByRest && (!needsReason || reason !== null);

  const onStart = () => {
    if (!canPressStart || start.isPending) return;
    confirmAction(
      {
        title: `Start ${game.awayName} at ${game.homeName}?`,
        message: needsReason
          ? "This can't be undone. The rest override and its reason are recorded with the game."
          : "This can't be undone.",
        confirmLabel: 'Start game',
      },
      () => (needsReason && reason !== null ? start.mutate({ restOverrideReason: reason }) : start.mutate())
    );
  };

  return (
    <View style={[styles.block, styles.card, { backgroundColor: theme.surfaceContainer }]}>
      <ThemedText type="smallBold">Lineups</ThemedText>
      {sides.map((s) => (
        <View key={s.teamId} style={styles.row}>
          <ThemedText>
            {s.name} ({s.side}): {STATUS_TEXT[s.status]}
          </ThemedText>
          {s.status === 'stale' ? (
            <ThemedText type="small" themeColor="onSurfaceVariant">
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
            <ThemedText type="small" themeColor="onSurfaceVariant">
              {anyStale
                ? 'Fix the lineups that need changes before the game can start.'
                : 'Both lineups need to be set before the game can start.'}
            </ThemedText>
          ) : null}
          {restingStarters.map((p) => (
            <ThemedText key={p.key} type="small" themeColor="onSurfaceVariant">
              {blockedByRest
                ? `${p.name} can't pitch until ${localDateTitle(p.until)}. Change the pitcher, or ask an owner to override.`
                : `${p.name} must rest until ${localDateTitle(p.until)}. As an owner you can start the game anyway.`}
            </ThemedText>
          ))}
          {needsReason ? (
            <TextField
              label="Rest override reason"
              value={restReason}
              onChangeText={setRestReason}
              placeholder="Why he can pitch anyway"
              autoCapitalize="sentences"
              error={restReason.trim().length > 0 && reason === null ? REST_REASON_MESSAGE : null}
            />
          ) : null}
          {start.isError ? <ErrorText>{startGameErrorMessage(start.error)}</ErrorText> : null}
          <PrimaryButton
            label="Start game"
            disabled={!canPressStart}
            loading={start.isPending}
            onPress={onStart}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.sm, alignSelf: 'stretch' },
  card: { borderRadius: Spacing.sm, padding: Spacing.md },
  row: { gap: Spacing.xs },
});
