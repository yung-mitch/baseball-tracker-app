import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useRef } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { BattingOrderList } from '@/components/BattingOrderList';
import { CountBadge } from '@/components/CountBadge';
import { Diamond } from '@/components/Diamond';
import { EndGameBanner, END_GAME_BLOCKED, useEndGameFlow } from '@/components/EndGameBanner';
import { GameScheduleActions } from '@/components/GameScheduleActions';
import { ScheduledGameLineups } from '@/components/ScheduledGameLineups';
import { Scoreboard } from '@/components/Scoreboard';
import { PlayByPlay } from '@/components/PlayByPlay';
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
import { useLiveGame } from '@/hooks/use-live-game';
import { useTheme } from '@/hooks/use-theme';
import {
  useGameState,
  usePlayByPlay,
  useGameTeams,
  usePlayerMap,
  useRestOverrides,
  type GameTeams,
  type PlayerMap,
} from '@/lib/game-api';
import { formatHalfInning, isMidAtBat, type GameState } from '@/lib/game-state';
import { STATUS_LABELS } from '@/lib/games-api';
import { useLeague } from '@/lib/league-context';
import { friendlyLoadError } from '@/lib/friendly-error';
import { LOAD_GAME_ERROR, scoringErrorText } from '@/lib/scoring-errors';
import { endPromptCopy, shouldPromptEnd } from '@/lib/pitch-rules';
import { usePermissions } from '@/lib/permissions';
const NO_PLAYERS: PlayerMap = new Map();
const OVERRIDES_LOAD_ERROR = "Couldn't load the rest overrides.";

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
  const { endGame, confirmEnd, promptEnd } = useEndGameFlow(gameId);
  const overrides = useRestOverrides(gameId);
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
  const live = state.status === 'in_progress';
  // Live games update by Realtime; pull-to-refresh below stays as the fallback (D-64).
  useLiveGame(gameId, live);
  const feed = usePlayByPlay(gameId);
  const gameQuery = useGameState(gameId);
  const refreshing = gameQuery.isRefetching || feed.isRefetching;
  const onRefresh = () => {
    void gameQuery.refetch();
    void feed.refetch();
  };

  // The end-of-game question is asked once, when the suggestion appears (mercy or regulation
  // complete), mid at-bat included: a runner event can bring in the winning run with the batter
  // still up, and end_game accepts that (D-52). A game opened with the suggestion already
  // standing, or one the scorer declined, gets the banner below instead. Only a scorer is asked, and only while the game is on. `asked` is undefined until
  // the first state is seen; the suggestion going away (an undo) lets it be asked again.
  const asked = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (state.end_reason === null) {
      asked.current = false;
      return;
    }
    if (asked.current === undefined) {
      asked.current = true;
      return;
    }
    if (canScore && live && shouldPromptEnd(state, asked.current)) {
      asked.current = true;
      promptEnd(state, endPromptCopy(state.end_reason, state.score, teams));
    }
    // promptEnd and teams change identity every render; the transition is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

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

  const open = (path: string) => router.push(`/game/${gameId}/${path}` as Href);
  const midAtBat = isMidAtBat(state);
  const battingName = state.batting_team_id === teams.homeTeamId ? teams.homeName : teams.awayName;

  const onEndGame = () => confirmEnd(state);
  const endText =
    live && canScore && state.end_reason
      ? endPromptCopy(state.end_reason, state.score, teams)
      : null;
  const overrideLines = (overrides.data ?? []).map((o) => ({
    key: `${o.pitcherId}-${o.createdAt}`,
    text: `Rest override: ${players.get(o.pitcherId)?.name ?? 'Unknown player'} — ${o.reason}`,
  }));

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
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

      {endText ? (
        <EndGameBanner
          text={endText}
          onEnd={onEndGame}
          loading={endGame.isPending}
          error={endGame.isError ? scoringErrorText(endGame.error) : null}
        />
      ) : null}

      {overrides.isError ? (
        <ErrorText>{OVERRIDES_LOAD_ERROR}</ErrorText>
      ) : overrideLines.length > 0 ? (
        <View style={styles.section} testID="rest-overrides">
          {overrideLines.map((line) => (
            <ThemedText key={line.key} type="small" themeColor="textSecondary">
              {line.text}
            </ThemedText>
          ))}
        </View>
      ) : null}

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

          {state.pitcher ? (
            <ThemedText type="small" themeColor="textSecondary">
              {`Pitching: ${players.get(state.pitcher.player_id)?.name ?? 'Unknown player'} (${state.pitcher.pitches} pitches)`}
            </ThemedText>
          ) : null}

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

      <PlayByPlay gameId={gameId} players={players} />

      {/* A postponed game's lineups can still be cleared, so its teams can change. */}
      {state.status === 'postponed' ? <ScheduledGameLineups gameId={gameId} game={teams} /> : null}

      {schedule}

      {live && canScore && !endText ? (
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
