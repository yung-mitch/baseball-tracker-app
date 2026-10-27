import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, SecondaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { confirmAction, confirmDestructive } from '@/lib/confirm';
import type { GameTeams } from '@/lib/game-api';
import { useLeagueDetails } from '@/lib/league-api';
import {
  allowedStatusActions,
  gameWhenLabel,
  isUsableTimeZone,
  scheduleErrorMessage,
  STATUS_ACTION_TARGET,
  type StatusAction,
} from '@/lib/schedule';
import { useSetGameStatus } from '@/lib/schedule-api';

const LABELS: Record<StatusAction, string> = {
  edit: 'Edit schedule',
  postpone: 'Postpone',
  cancel: 'Cancel game',
  forfeit: 'Forfeit',
  restore: 'Restore',
  reschedule: 'Reschedule',
  reopen: 'Reopen game',
};

/** What forfeiting a game that was started says: its plays stay, but it is closed for good. */
export const FORFEIT_STARTED_MESSAGE =
  "The plays recorded so far are kept, but it can't be scored or reopened.";

/** The order the buttons show in: the everyday ones first, the weighty ones last. */
const ORDER: StatusAction[] = ['edit', 'reschedule', 'restore', 'postpone', 'cancel', 'forfeit', 'reopen'];

/**
 * A game's when and where (in the league's time zone) for everyone, the forfeit winner of a
 * forfeited game, and for league staff the schedule and status actions `allowedStatusActions`
 * offers: edit, postpone, cancel, forfeit (after picking the winner), restore, reschedule and
 * reopen. Each move asks first; the database decides (`games_update_guard`). Pass `canManage`
 * false for anyone who is not league staff of the game's own league.
 */
export function GameScheduleActions({
  gameId,
  game,
  canManage,
}: {
  gameId: string;
  game: GameTeams;
  canManage: boolean;
}) {
  const router = useRouter();
  const theme = useTheme();
  const league = useLeagueDetails();
  const setStatus = useSetGameStatus();
  const [pickingWinner, setPickingWinner] = useState(false);

  // The active league's zone only says something about a game of that league.
  const timeZone =
    league.data && league.data.id === game.leagueId && isUsableTimeZone(league.data.timezone)
      ? league.data.timezone
      : null;
  const when = timeZone ? gameWhenLabel(game.scheduledAt, timeZone) : null;
  const whenWhere = [when, game.venue].filter(Boolean).join(' · ');
  const winner =
    game.status === 'forfeited' && game.forfeitWinnerTeamId
      ? game.forfeitWinnerTeamId === game.homeTeamId
        ? game.homeName
        : game.awayName
      : null;

  const offered = allowedStatusActions(game, { canManageLeague: canManage });
  const actions = ORDER.filter((a) => offered.includes(a));

  const move = (status: string, forfeitWinnerTeamId?: string) =>
    setStatus.mutate({
      gameId,
      status,
      ...(forfeitWinnerTeamId ? { forfeitWinnerTeamId } : {}),
      from: game.status,
    });

  const matchup = `${game.awayName} at ${game.homeName}`;
  const run = (action: StatusAction) => {
    if (setStatus.isPending) return;
    switch (action) {
      case 'edit':
        router.push(`/game/${gameId}/schedule` as Href);
        return;
      case 'reschedule':
        router.push(`/game/${gameId}/schedule?reschedule=1` as Href);
        return;
      case 'forfeit':
        setPickingWinner(true);
        return;
      case 'postpone':
        confirmAction(
          {
            title: 'Postpone this game?',
            message: `${matchup} stays on the schedule as Postponed until you reschedule it.`,
            confirmLabel: 'Postpone',
          },
          () => move(STATUS_ACTION_TARGET.postpone)
        );
        return;
      case 'cancel':
        confirmDestructive(
          {
            title: 'Cancel this game?',
            message: `${matchup} stays on the schedule as Cancelled. League staff can restore it later.`,
            confirmLabel: 'Cancel game',
          },
          () => move(STATUS_ACTION_TARGET.cancel)
        );
        return;
      case 'restore':
        confirmAction(
          {
            title: 'Restore this game?',
            message: `${matchup} goes back on the schedule as Scheduled.`,
            confirmLabel: 'Restore',
          },
          () => move(STATUS_ACTION_TARGET.restore)
        );
        return;
      case 'reopen':
        confirmAction(
          {
            title: 'Reopen this game?',
            message: 'It goes back to In progress so scoring can carry on. Use this only for a game ended by mistake.',
            confirmLabel: 'Reopen game',
          },
          () => move(STATUS_ACTION_TARGET.reopen)
        );
        return;
    }
  };

  // A game that was never started is forfeited outright; one that was keeps its plays.
  const started = game.status === 'in_progress' || game.status === 'suspended' || game.status === 'final';
  const forfeitTo = (teamId: string, name: string) =>
    confirmDestructive(
      {
        title: 'Forfeit this game?',
        message: started
          ? FORFEIT_STARTED_MESSAGE
          : `${name} win by forfeit. A forfeited game can't be moved to another status afterwards.`,
        confirmLabel: 'Forfeit',
      },
      () => {
        setPickingWinner(false);
        move(STATUS_ACTION_TARGET.forfeit, teamId);
      }
    );

  if (!whenWhere && !winner && actions.length === 0 && !setStatus.isError) return null;

  return (
    <View style={styles.box}>
      {whenWhere ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.centered}>
          {whenWhere}
        </ThemedText>
      ) : null}
      {winner ? (
        <ThemedText type="smallBold" style={styles.centered}>
          {winner} win by forfeit.
        </ThemedText>
      ) : null}
      {pickingWinner && actions.includes('forfeit') ? (
        <View style={[styles.picker, { backgroundColor: theme.backgroundElement }]}>
          <ThemedText type="smallBold">Who wins by forfeit?</ThemedText>
          <SecondaryButton label={`${game.homeName} win`} onPress={() => forfeitTo(game.homeTeamId, game.homeName)} />
          <SecondaryButton label={`${game.awayName} win`} onPress={() => forfeitTo(game.awayTeamId, game.awayName)} />
          <SecondaryButton label="Keep the game" onPress={() => setPickingWinner(false)} />
        </View>
      ) : null}
      {actions.length > 0 ? (
        <View style={styles.actions}>
          {actions.map((action) => (
            <SecondaryButton
              key={action}
              label={LABELS[action]}
              destructive={action === 'cancel' || action === 'forfeit'}
              loading={setStatus.isPending && action !== 'edit' && action !== 'reschedule'}
              onPress={() => run(action)}
            />
          ))}
        </View>
      ) : null}
      {setStatus.isError ? (
        <ErrorText>{scheduleErrorMessage(setStatus.error, 'Could not change the game.')}</ErrorText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.two },
  centered: { textAlign: 'center' },
  picker: { gap: Spacing.two, borderRadius: Spacing.two, padding: Spacing.three },
  actions: { gap: Spacing.two },
});
