import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { BattingOrderList, TextAction } from '@/components/BattingOrderList';
import { CountBadge } from '@/components/CountBadge';
import { Diamond } from '@/components/Diamond';
import { EndGameBanner, END_GAME_BLOCKED, useEndGameFlow } from '@/components/EndGameBanner';
import { GameScheduleActions } from '@/components/GameScheduleActions';
import { ScheduledGameLineups } from '@/components/ScheduledGameLineups';
import { Scoreboard } from '@/components/Scoreboard';
import { SlotNameSheet } from '@/components/SlotNameSheet';
import { PlayByPlay } from '@/components/PlayByPlay';
import { OTHER_LEAGUE_BODY, OTHER_LEAGUE_TITLE, ViewOnlyBadge } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  BottomBar,
  Card,
  ErrorText,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
  SectionLabel,
  Sheet,
  StaleDataBanner,
  StatusPill,
} from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useLiveGame } from '@/hooks/use-live-game';
import { useTheme } from '@/hooks/use-theme';
import {
  useAddSlot,
  useGameRoster,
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
  const [menuOpen, setMenuOpen] = useState(false);
  // Naming a name-only side's slot (0 is the pitcher); optional and never prompted.
  const [naming, setNaming] = useState<{ teamId: string; slot: number } | null>(null);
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
        <ThemedText themeColor="onSurfaceVariant" style={styles.centered}>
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
  // The naming controls are a scorer's, for a name-only side.
  const nameOnlyTeam = (teamId: string | null): string | null =>
    canScore && teamId !== null && (teamId === teams.homeTeamId ? teams.homeNameOnly : teams.awayNameOnly)
      ? teamId
      : null;
  const nameBattingId = nameOnlyTeam(state.batting_team_id);
  const nameFieldingId = nameOnlyTeam(state.fielding_team_id);
  const namingName = naming && (naming.teamId === teams.homeTeamId ? teams.homeName : teams.awayName);

  const onEndGame = () => confirmEnd(state);
  const endText =
    live && canScore && state.end_reason
      ? endPromptCopy(state.end_reason, state.score, teams)
      : null;
  const overrideLines = (overrides.data ?? []).map((o) => ({
    key: `${o.pitcherId}-${o.createdAt}`,
    text: `Rest override: ${players.get(o.pitcherId)?.name ?? 'Unknown player'} — ${o.reason}`,
  }));

  // The header menu (D-84) holds End game and, for league staff, the schedule and status actions
  // of a live game. Everyone else keeps the when-and-where line in the page.
  const canEndHere = live && canScore && !endText;
  const menuHasActions = live && (canScore || (canManageLeague && !otherLeague));
  const scorerBar = live && canScore;

  const situation =
    live && state.inning !== null && state.half !== null ? (
      <>
        <ThemedText
          type="labelMd"
          accessibilityLabel={`${state.half === 'top' ? 'Top' : 'Bottom'} of inning ${state.inning}`}
          style={[styles.inning, { color: theme.primaryFixed }]}>
          {state.half === 'top' ? '▲' : '▼'} {formatHalfInning(state.inning, state.half)}
        </ThemedText>
        <Diamond runners={state.runners} onPine />
        <CountBadge balls={state.balls} strikes={state.strikes} fouls={state.fouls} outs={state.outs} />
      </>
    ) : null;

  const limit = state.pitch_limit;
  const pitcherName = state.pitcher ? (players.get(state.pitcher.player_id)?.name ?? 'Unknown player') : null;

  return (
    <View style={styles.flex}>
      {menuHasActions ? (
        <Stack.Screen
          options={{
            headerRight: () => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Game menu"
                accessibilityHint="Schedule, status and End game"
                hitSlop={4}
                onPress={() => setMenuOpen(true)}
                style={styles.menuButton}>
                <MaterialIcons name="more-vert" size={24} color={theme.onPrimaryFill} aria-hidden />
              </Pressable>
            ),
          }}
        />
      ) : null}
      <ScrollView
        style={styles.flex}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={styles.content}>
        {!canScore ? <ViewOnlyBadge /> : null}
        {otherLeague ? (
          <View style={styles.otherLeague}>
            <ThemedText type="smallBold" style={styles.centered}>
              {OTHER_LEAGUE_TITLE}
            </ThemedText>
            <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.centered}>
              {OTHER_LEAGUE_BODY}
            </ThemedText>
          </View>
        ) : null}

        {!live ? (
          <View accessibilityRole="header" style={styles.statusRow}>
            <StatusPill label={STATUS_LABELS[state.status] ?? state.status} tone="pine" />
          </View>
        ) : null}

        <Scoreboard
          linescore={state.linescore}
          state={state}
          away={teams.awayTeam}
          home={teams.homeTeam}
          situation={situation}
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
              <ThemedText key={line.key} type="small" themeColor="onSurfaceVariant">
                {line.text}
              </ThemedText>
            ))}
          </View>
        ) : null}

        {live && state.inning !== null && state.half !== null ? (
          <>
            <View style={styles.section}>
              <SectionLabel>{`${battingName} batting`}</SectionLabel>
              <BattingOrder
                gameId={gameId}
                state={state}
                players={players}
                nameTeamId={nameBattingId}
                onName={(slot) => nameBattingId && setNaming({ teamId: nameBattingId, slot })}
              />
            </View>

            {state.pitcher ? (
              <Card style={styles.pitcher}>
                <View style={styles.pitcherLine}>
                  <ThemedText type="smallBold" style={styles.flex} numberOfLines={1}>
                    {`Pitching: ${pitcherName}`}
                  </ThemedText>
                  {nameFieldingId ? (
                    <TextAction
                      label="Name"
                      accessibilityLabel="Name pitcher"
                      onPress={() => setNaming({ teamId: nameFieldingId, slot: 0 })}
                    />
                  ) : null}
                  <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.tabular}>
                    {limit !== null
                      ? `${state.pitcher.pitches} of ${limit} pitches`
                      : `${state.pitcher.pitches} pitches`}
                  </ThemedText>
                </View>
                {limit !== null && limit > 0 ? (
                  <View
                    accessibilityRole="progressbar"
                    accessibilityLabel={`${state.pitcher.pitches} of ${limit} pitches`}
                    style={[styles.meter, { backgroundColor: theme.surfaceVariant }]}>
                    <View
                      style={[
                        styles.meterFill,
                        {
                          width: `${Math.min(100, (state.pitcher.pitches / limit) * 100)}%`,
                          backgroundColor: theme.trophyGold,
                        },
                      ]}
                    />
                  </View>
                ) : null}
              </Card>
            ) : null}
          </>
        ) : null}

        {live
          ? [
              { id: teams.homeTeamId, name: teams.homeName },
              { id: teams.awayTeamId, name: teams.awayName },
            ].map((team) =>
              nameOnlyTeam(team.id) ? (
                <TeamLineup
                  key={team.id}
                  gameId={gameId}
                  teamId={team.id}
                  teamName={team.name}
                  version={state.version}
                  onName={(slot) => setNaming({ teamId: team.id, slot })}
                />
              ) : null
            )
          : null}

        <PlayByPlay gameId={gameId} players={players} recent={live ? 3 : undefined} />

        {/* A postponed game's lineups can still be cleared, so its teams can change. */}
        {state.status === 'postponed' ? <ScheduledGameLineups gameId={gameId} game={teams} /> : null}

        {menuHasActions ? null : schedule}
      </ScrollView>

      <BottomBar>
        <BarButton icon="table-chart" label="Box" accessibilityLabel="Box score" onPress={() => open('box-score')} />
        {state.status === 'final' ? (
          <View style={styles.flex}>
            <SecondaryButton label="Results" onPress={() => open('results')} />
          </View>
        ) : null}
        {scorerBar ? (
          <>
            {/* A name-only side has no substitutions (the database refuses them); two such sides leave none to make. */}
            {teams.homeNameOnly && teams.awayNameOnly ? null : (
              <BarButton
                icon="swap-horiz"
                label="Subs"
                accessibilityLabel="Substitutions"
                onPress={() => open('substitutions')}
              />
            )}
            <View style={styles.flex}>
              <PrimaryButton label="Score at-bat" large onPress={() => open('pitch')} />
            </View>
          </>
        ) : null}
      </BottomBar>

      {naming ? (
        <SlotNameSheet
          visible
          gameId={gameId}
          teamId={naming.teamId}
          teamName={namingName ?? ''}
          slot={naming.slot}
          version={state.version}
          onClose={() => setNaming(null)}
        />
      ) : null}

      <Sheet
        visible={menuOpen}
        title="Game"
        subtitle={`${teams.awayName} at ${teams.homeName}`}
        onClose={() => setMenuOpen(false)}>
        {schedule}
        {canEndHere ? (
          <View style={styles.endGame}>
            <SecondaryButton
              label="End game"
              destructive
              disabled={midAtBat}
              loading={endGame.isPending}
              onPress={() => {
                setMenuOpen(false);
                onEndGame();
              }}
            />
            {midAtBat ? (
              <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.centered}>
                {END_GAME_BLOCKED}
              </ThemedText>
            ) : null}
          </View>
        ) : null}
      </Sheet>
      {endGame.isError && canEndHere ? (
        <View style={styles.endError}>
          <ErrorText>{scoringErrorText(endGame.error)}</ErrorText>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The batting order. For a scorer on a name-only team it also carries the optional "Name" and
 * "Add batter" controls (`nameTeamId` is that team); anyone else sees names only.
 */
function BattingOrder({
  gameId,
  state,
  players,
  nameTeamId,
  onName,
}: {
  gameId: string;
  state: GameState;
  players: PlayerMap;
  nameTeamId: string | null;
  onName: (slot: number) => void;
}) {
  const addSlot = useAddSlot(gameId);
  return (
    <>
      <BattingOrderList
        addDisabled={addSlot.isPending}
        batter={state.batter}
        onDeck={state.on_deck}
        inHole={state.in_hole}
        players={players}
        onName={nameTeamId ? onName : undefined}
        onAddBatter={
          nameTeamId
            ? () => addSlot.mutate({ teamId: nameTeamId, expectedVersion: state.version })
            : undefined
        }
      />
      {addSlot.isError ? <ErrorText>{addSlot.error.message}</ErrorText> : null}
    </>
  );
}

/**
 * A name-only team's whole order, collapsed by default so the scoring screen stays uncrowded: every
 * slot with its display name and a quiet "Name", so a batter who already hit can be named without
 * waiting for the order to come round, and "Add batter" at the end. Slots come from the game
 * roster (the starting slots plus live add_slot substitutions): the team's players by order.
 */
function TeamLineup({
  gameId,
  teamId,
  teamName,
  version,
  onName,
}: {
  gameId: string;
  teamId: string;
  teamName: string;
  version: number;
  onName: (slot: number) => void;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const roster = useGameRoster(gameId);
  const addSlot = useAddSlot(gameId);
  const slots = roster.data
    ? [...roster.data.orderOf]
        .filter(([id, order]) => order >= 1 && roster.data.teamOf.get(id) === teamId)
        .sort((a, b) => a[1] - b[1])
    : [];
  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${teamName} lineup`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)}
        style={styles.lineupToggle}>
        <ThemedText type="labelLg" themeColor="onSurfaceVariant">
          {`${teamName} lineup`}
        </ThemedText>
        <MaterialIcons name={open ? 'expand-less' : 'expand-more'} size={20} color={theme.onSurfaceVariant} aria-hidden />
      </Pressable>
      {open ? (
        <Card style={styles.lineupCard}>
          {roster.isPending ? <LoadingState /> : null}
          {slots.map(([id, order]) => (
            <View key={id} style={styles.pitcherLine}>
              <ThemedText type="small" style={styles.flex} numberOfLines={1}>
                {`${order}. ${roster.data?.players.get(id)?.name ?? 'Unknown player'}`}
              </ThemedText>
              <TextAction label="Name" accessibilityLabel={`Name ${teamName} batter ${order}`} onPress={() => onName(order)} />
            </View>
          ))}
          <TextAction
            label="Add batter"
            accessibilityLabel={`Add batter to ${teamName}`}
            disabled={addSlot.isPending}
            onPress={() => addSlot.mutate({ teamId, expectedVersion: version })}
          />
          {addSlot.isError ? <ErrorText>{addSlot.error.message}</ErrorText> : null}
        </Card>
      ) : null}
    </View>
  );
}

/** A square utility button of the bottom bar: an icon over a short uppercase label. */
function BarButton({
  icon,
  label,
  accessibilityLabel,
  onPress,
}: {
  icon: 'table-chart' | 'swap-horiz';
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [
        styles.barButton,
        { backgroundColor: theme.surfaceContainer, borderColor: theme.chalkLine },
        pressed && { backgroundColor: theme.surfaceContainerHigh },
      ]}>
      <MaterialIcons name={icon} size={20} color={theme.onSurface} aria-hidden />
      <ThemedText type="labelSm" style={styles.barLabel}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  staleRow: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
  },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: Spacing.md,
  },
  notStarted: { paddingTop: Spacing.lg },
  centered: { textAlign: 'center' },
  otherLeague: { gap: Spacing.xs },
  statusRow: { alignItems: 'center' },
  inning: { fontWeight: '700' },
  section: { gap: Spacing.sm },
  pitcher: { paddingHorizontal: Spacing.md, paddingVertical: 12, gap: Spacing.sm },
  pitcherLine: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.sm },
  tabular: { fontVariant: ['tabular-nums'] },
  meter: { height: 6, borderRadius: Radius.full, overflow: 'hidden' },
  meterFill: { height: 6 },
  lineupToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: MIN_TOUCH },
  lineupCard: { paddingHorizontal: Spacing.md, paddingVertical: 12, gap: Spacing.sm },
  menuButton: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  barButton: {
    width: 64,
    height: 56,
    borderRadius: Radius.default,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  barLabel: { fontSize: 10, letterSpacing: 0.4 },
  endGame: { gap: Spacing.sm },
  endError: { paddingHorizontal: Spacing.md, paddingBottom: Spacing.sm },
});
