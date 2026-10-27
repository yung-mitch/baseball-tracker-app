import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BattingOrderList } from '@/components/BattingOrderList';
import { CountBadge } from '@/components/CountBadge';
import { Diamond } from '@/components/Diamond';
import { GameScheduleActions } from '@/components/GameScheduleActions';
import { ScheduledGameLineups } from '@/components/ScheduledGameLineups';
import { Scoreboard } from '@/components/Scoreboard';
import { OTHER_LEAGUE_BODY, OTHER_LEAGUE_TITLE, ViewOnlyBadge } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  ErrorText,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  StaleDataBanner,
} from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { confirmDestructive } from '@/lib/confirm';
import {
  useEndGame,
  useGameState,
  useGameTeams,
  usePlayerMap,
  type GameTeams,
  type PlayerMap,
} from '@/lib/game-api';
import { formatHalfInning, isMidAtBat, type GameState } from '@/lib/game-state';
import { STATUS_LABELS } from '@/lib/games-api';
import { useLeague } from '@/lib/league-context';
import { friendlyLoadError } from '@/lib/friendly-error';
import { LOAD_GAME_ERROR, scoringErrorText } from '@/lib/scoring-errors';
import { usePermissions } from '@/lib/permissions';

const END_GAME_BLOCKED = 'Finish or undo the current at-bat first.';
const NO_PLAYERS: PlayerMap = new Map();

export default function GameOverviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const state = useGameState(id);
  const teams = useGameTeams(id);
  const players = usePlayerMap(id);

  const title = teams.data ? `${teams.data.awayName} at ${teams.data.homeName}` : 'Game';

  // Player names are cosmetic: they never hold up or replace the overview (names fall back to
  // "Unknown player"). The state and the teams block only while there is nothing to show; a
  // failed refetch with data in hand keeps the screen and shows a notice instead.
  const failed = [state, teams, players].filter((q) => q.isError);
  const retry = () => failed.forEach((q) => void q.refetch());

  let body;
  let stale = false;
  if (state.isPending || teams.isPending) {
    body = <LoadingState />;
  } else if (!state.data || !teams.data) {
    const message = friendlyLoadError([state, teams].find((q) => q.isError)?.error, LOAD_GAME_ERROR);
    body = <ListError message={message} onRetry={retry} />;
  } else {
    stale = failed.length > 0;
    body = (
      <Overview
        gameId={id}
        state={state.data}
        teams={teams.data}
        players={players.data ?? NO_PLAYERS}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen options={{ title }} />
      {stale ? (
        <View style={styles.staleRow}>
          <StaleDataBanner onRetry={retry} />
        </View>
      ) : null}
      {body}
    </ThemedView>
  );
}

function Overview({
  gameId,
  state,
  teams,
  players,
}: {
  gameId: string;
  state: GameState;
  teams: GameTeams;
  players: PlayerMap;
}) {
  const router = useRouter();
  const theme = useTheme();
  const endGame = useEndGame(gameId);
  // Scoring controls are for league staff and the scoring team's staff; the DB enforces it too.
  // A game of another league (a deep link, or a screen left open across a league switch) is
  // read-only: canScoreGame refuses it, and a note says why.
  const { canScoreGame, canManageLeague } = usePermissions();
  const canScore = canScoreGame(teams);
  const { activeLeague } = useLeague();
  const otherLeague = activeLeague !== null && teams.leagueId !== activeLeague.id;
  // The schedule and status actions are league staff's, and only for a game of the active league.
  const schedule = (
    <GameScheduleActions gameId={gameId} game={teams} canManage={canManageLeague && !otherLeague} />
  );

  if (state.status === 'scheduled') {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, styles.notStarted]}>
        <ThemedText type="subtitle" style={styles.centered}>
          Not started yet
        </ThemedText>
        <ThemedText themeColor="textSecondary" style={styles.centered}>
          {teams.awayName} at {teams.homeName} was set up but has not been started, so there is
          nothing to score yet.
        </ThemedText>
        {/* Lineups and Start game, beside (not inside) the schedule and status actions. */}
        <ScheduledGameLineups gameId={gameId} game={teams} />
        {schedule}
      </ScrollView>
    );
  }

  const live = state.status === 'in_progress';
  const open = (path: string) => router.push(`/game/${gameId}/${path}` as Href);
  const midAtBat = isMidAtBat(state);
  const battingName = state.batting_team_id === teams.homeTeamId ? teams.homeName : teams.awayName;

  const onEndGame = () => {
    if (!live || midAtBat || endGame.isPending) return;
    confirmDestructive(
      {
        title: 'End this game?',
        message: 'The game becomes final and no more pitches can be scored.',
        confirmLabel: 'End game',
      },
      () =>
        endGame.mutate(
          { expectedVersion: state.version },
          { onSuccess: () => router.replace('/games' as Href) }
        )
    );
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}>
      {!canScore ? <ViewOnlyBadge /> : null}
      {otherLeague ? (
        <View style={styles.otherLeague}>
          <ThemedText type="smallBold" style={styles.centered}>
            {OTHER_LEAGUE_TITLE}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" style={styles.centered}>
            {OTHER_LEAGUE_BODY}
          </ThemedText>
        </View>
      ) : null}

      {!live ? (
        <View
          accessibilityRole="header"
          style={[styles.banner, { backgroundColor: theme.backgroundSelected }]}>
          <ThemedText type="smallBold" style={styles.centered}>
            {STATUS_LABELS[state.status] ?? state.status}
          </ThemedText>
        </View>
      ) : null}

      <Scoreboard
        linescore={state.linescore}
        state={state}
        away={teams.awayTeam}
        home={teams.homeTeam}
      />

      {live && state.inning !== null && state.half !== null ? (
        <>
          <View style={[styles.panel, { backgroundColor: theme.backgroundElement }]}>
            <View style={styles.situation}>
              <ThemedText
                type="subtitle"
                accessibilityLabel={`${state.half === 'top' ? 'Top' : 'Bottom'} of inning ${state.inning}`}>
                {state.half === 'top' ? '▲' : '▼'} {formatHalfInning(state.inning, state.half)}
              </ThemedText>
              <ThemedText type="default" style={styles.outs}>
                {state.outs} {state.outs === 1 ? 'out' : 'outs'}
              </ThemedText>
              <CountBadge balls={state.balls} strikes={state.strikes} fouls={state.fouls} />
            </View>
            <Diamond runners={state.runners} />
          </View>

          <View style={styles.section}>
            <ThemedText type="smallBold" themeColor="textSecondary">
              {battingName} batting
            </ThemedText>
            <BattingOrderList
              batter={state.batter}
              onDeck={state.on_deck}
              inHole={state.in_hole}
              players={players}
            />
          </View>

          {canScore ? <PrimaryButton label="Score at-bat" onPress={() => open('pitch')} /> : null}
        </>
      ) : null}

      <View style={styles.actions}>
        <SecondaryButton label="Box score" onPress={() => open('box-score')} />
        {live && canScore ? (
          <SecondaryButton label="Substitutions" onPress={() => open('substitutions')} />
        ) : null}
      </View>

      {/* A postponed game's lineups can still be cleared, so its teams can change. */}
      {state.status === 'postponed' ? <ScheduledGameLineups gameId={gameId} game={teams} /> : null}

      {schedule}

      {live && canScore ? (
        <View style={styles.endGame}>
          <SecondaryButton
            label="End game"
            destructive
            disabled={midAtBat}
            loading={endGame.isPending}
            onPress={onEndGame}
          />
          {midAtBat ? (
            <ThemedText type="small" themeColor="textSecondary" style={styles.centered}>
              {END_GAME_BLOCKED}
            </ThemedText>
          ) : null}
          {endGame.isError ? <ErrorText>{scoringErrorText(endGame.error)}</ErrorText> : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  staleRow: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
  },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.three,
    gap: Spacing.three,
  },
  notStarted: { paddingTop: Spacing.four },
  centered: { textAlign: 'center' },
  otherLeague: { gap: Spacing.one },
  banner: { borderRadius: Spacing.two, padding: Spacing.two },
  panel: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
    borderRadius: Spacing.two,
    padding: Spacing.three,
  },
  situation: { flex: 1, gap: Spacing.two },
  outs: { fontWeight: '600' },
  section: { gap: Spacing.two },
  actions: { gap: Spacing.two },
  endGame: { gap: Spacing.two, marginTop: Spacing.three },
});
