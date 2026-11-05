import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { scorebookName } from '@/components/BattingOrderList';
import { CountBeads } from '@/components/CountBadge';
import { Diamond } from '@/components/Diamond';
import { EndGameBanner, useEndGameFlow } from '@/components/EndGameBanner';
import { PitchCountBanner } from '@/components/PitchCountBanner';
import { ScoringGuard } from '@/components/role-ui';
import { StrikeZone } from '@/components/StrikeZone';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  ErrorText,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
  StaleDataBanner,
} from '@/components/ui';
import { FontFamily, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';
import {
  useGameState,
  useGameTeams,
  usePlayerMap,
  useRecordFreeBase,
  useRecordPitch,
  useUndoLast,
  type FreeBaseKind,
  type GameTeams,
  type PitchOutcome,
  type PitchZone,
} from '@/lib/game-api';
import { formatHalfInning, ordinal, type GameState, type PlayerInfo } from '@/lib/game-state';
import { friendlyLoadError } from '@/lib/friendly-error';
import { endPromptCopy, pitchBanner } from '@/lib/pitch-rules';
import { LOAD_GAME_ERROR, scoringErrorText } from '@/lib/scoring-errors';
import { useGoToOverview } from '@/lib/nav';
import { useLeaveAfterPlay } from '@/lib/at-bat-flow';
import { defaultAbbreviation } from '@/lib/team';

/** How long the result banner stays up before the next batter or the overview. */
export const RESULT_BANNER_MS = 900;
const OUTCOME_HEIGHT = 72;

const STRIKE_TYPES: readonly PitchOutcome[] = ['called_strike', 'swinging_strike', 'foul_tip'];

type Action = { pitch: PitchOutcome } | { freeBase: FreeBaseKind };

/** The words for how a plate appearance ended, from the count before the pitch. */
function resultLabel(before: GameState, action: Action): string {
  if ('freeBase' in action) return action.freeBase === 'hbp' ? 'Hit by pitch' : 'Walk';
  if (action.pitch === 'ball' && before.balls >= 3) return 'Walk';
  if (STRIKE_TYPES.includes(action.pitch) && before.strikes >= 2) return 'Strikeout';
  return 'At-bat over';
}

/** The banner text, or null when the plate appearance is still going. */
function resultBanner(before: GameState, after: GameState, action: Action): string | null {
  if (after.pa_open) return null;
  const sideChanged = before.inning !== after.inning || before.half !== after.half;
  let text = resultLabel(before, action);
  if (sideChanged && after.inning !== null && after.half !== null) {
    text += `. Side retired. ${formatHalfInning(after.inning, after.half)}.`;
  } else if (after.outs > before.outs) {
    text += `. Out ${after.outs}.`;
  }
  return text;
}

function PitchContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const state = useGameState(id);
  const players = usePlayerMap(id);
  // Only the end-of-game banner needs the team names, so they never hold the screen up.
  const teams = useGameTeams(id);

  // A failed refetch with data still in hand keeps the screen (and the marked zone); only a
  // query that has nothing to show is an error page.
  const failed = [state, players].filter((q) => q.isError);
  const retry = () => failed.forEach((q) => void q.refetch());

  let body;
  let stale = false;
  if (state.isPending || players.isPending) {
    body = <LoadingState />;
  } else if (!state.data || !players.data) {
    const message = friendlyLoadError(failed.find((q) => q.error)?.error, LOAD_GAME_ERROR);
    body = <ListError message={message} onRetry={retry} />;
  } else {
    stale = failed.length > 0;
    body = (
      <PitchEntry
        gameId={id}
        state={state.data}
        players={players.data}
        teams={teams.data ?? null}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen options={{ title: 'Pitch' }} />
      {stale ? (
        <View style={styles.staleRow}>
          <StaleDataBanner onRetry={retry} />
        </View>
      ) : null}
      {body}
    </ThemedView>
  );
}

/** Opened without scoring rights (a deep link), this shows a read-only notice, not the controls. */
export default function PitchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <ScoringGuard gameId={id}>
      <PitchContent />
    </ScoringGuard>
  );
}

function PitchEntry({
  gameId,
  state,
  players,
  teams,
}: {
  gameId: string;
  state: GameState;
  players: ReadonlyMap<string, PlayerInfo>;
  teams: GameTeams | null;
}) {
  const theme = useTheme();
  const { cardBorderWidth } = useElevation();
  const router = useRouter();
  const { endGame, confirmEnd } = useEndGameFlow(gameId);
  const recordPitch = useRecordPitch(gameId);
  const recordFreeBase = useRecordFreeBase(gameId);
  const undoLast = useUndoLast(gameId);

  const [zone, setZone] = useState<PitchZone | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  // Set synchronously so a second press in the same tick cannot start a second request.
  const busy = useRef(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (leaveTimer.current) clearTimeout(leaveTimer.current);
    },
    []
  );

  // The mark, and any error, belong to one batter: the screen stays up between batters, so a mark
  // left from an in-play trip must not carry to the next one.
  const batterKey = state.batter ? `${state.inning}${state.half}:${state.batter.batting_order}:${state.batter.player_id}` : '';
  const [markBatter, setMarkBatter] = useState(batterKey);
  if (markBatter !== batterKey) {
    setMarkBatter(batterKey);
    setZone(null);
    setError(null);
  }

  const goToOverview = useGoToOverview(gameId);
  const leaveAfterPlay = useLeaveAfterPlay(gameId);

  const pending = recordPitch.isPending || recordFreeBase.isPending || undoLast.isPending;
  const locked = pending || banner !== null;
  // The pitcher is at his limit between batters: no pitch, free base or ball in play can be
  // recorded until a pitching change. Undo and the runner events stay open (the database allows both).
  const changeRequired = state.pitcher_change_required;
  const outcomesLocked = locked || changeRequired;

  if (state.status !== 'in_progress' || !state.batter) {
    return (
      <View style={styles.message}>
        {banner ? <ResultBanner text={banner} /> : null}
        <ThemedText type="subtitle" style={styles.centered}>
          Nothing to score
        </ThemedText>
        <ThemedText themeColor="onSurfaceVariant" style={styles.centered}>
          {state.status === 'in_progress'
            ? 'There is no batter up right now.'
            : 'This game is not in progress, so no more pitches can be scored.'}
        </ThemedText>
        <PrimaryButton label="Back to game" onPress={goToOverview} />
      </View>
    );
  }

  const batter = state.batter;
  const player = players.get(batter.player_id);
  const name = player?.name ?? 'Unknown player';
  const jerseySpoken = player?.jersey ? `, jersey ${player.jersey}` : '';

  /** Runs one write. `start` fires the mutation; the callbacks handle the outcome. */
  function submit(
    action: Action | null,
    start: (callbacks: {
      onSuccess: (next: GameState) => void;
      onError: (e: Error) => void;
      onSettled: () => void;
    }) => void
  ) {
    // `action` is null for Undo, which a required change does not block.
    if (busy.current || locked || (changeRequired && action !== null)) return;
    busy.current = true;
    setError(null);
    start({
      onSuccess: (next) => {
        setZone(null);
        const text = action ? resultBanner(state, next, action) : null;
        if (text) {
          setBanner(text);
          // Same half: the banner clears and the screen unlocks on the next batter. A side change,
          // an end-of-game prompt or a finished game leaves for the overview or the results.
          leaveTimer.current = setTimeout(
            () => leaveAfterPlay(state, next, () => setBanner(null)),
            RESULT_BANNER_MS
          );
        }
      },
      onError: (e) => setError(scoringErrorText(e)),
      onSettled: () => {
        busy.current = false;
      },
    });
  }

  const onOutcome = (outcome: PitchOutcome) =>
    submit({ pitch: outcome }, (cb) => recordPitch.mutate({ outcome, zone, expectedVersion: state.version }, cb));
  const onFreeBase = (kind: FreeBaseKind) =>
    submit({ freeBase: kind }, (cb) =>
      recordFreeBase.mutate(
        { kind, zone: kind === 'hbp' ? zone : null, expectedVersion: state.version },
        cb
      )
    );
  const onUndo = () => submit(null, (cb) => undoLast.mutate({ expectedVersion: state.version }, cb));

  const onInPlay = () => {
    if (busy.current || outcomesLocked) return;
    const params: Record<string, string> = { id: gameId };
    if (zone) {
      params.zone_x = String(zone.zone_x);
      params.zone_y = String(zone.zone_y);
    }
    // The in-play route is added with the in-play screen, so it is not in the typed routes yet.
    router.push({ pathname: '/game/[id]/in-play', params } as unknown as Href);
  };

  const onChangePitcher = () => {
    if (busy.current || locked || state.fielding_team_id === null) return;
    router.push(
      `/game/${gameId}/substitutions?teamId=${state.fielding_team_id}&type=pitching_change` as Href
    );
  };

  const count = pitchBanner(state);
  const endText =
    state.end_reason && teams ? endPromptCopy(state.end_reason, state.score, teams) : null;

  const hasRunners = state.runners.first !== null || state.runners.second !== null || state.runners.third !== null;
  const onRunners = () => {
    if (busy.current || locked || !hasRunners) return;
    router.push({ pathname: '/game/[id]/runners', params: { id: gameId } } as unknown as Href);
  };

  const bats = player?.bats ?? null;
  const subtitle = [`Batting ${ordinal(batter.batting_order)}`, bats ? `Bats ${bats}` : null]
    .filter(Boolean)
    .join(' · ');
  const short = (team: GameTeams['awayTeam'] | undefined, fallback: string) =>
    (team?.abbreviation || (team ? defaultAbbreviation(team.name) : '') || fallback).toUpperCase();

  return (
    <SafeAreaView edges={['bottom']} style={styles.flex}>
      <Stack.Screen
        options={{
          // The batter is the title: number and name, with the order and side under it.
          headerTitle: () => (
            <View
              accessible
              accessibilityRole="header"
              accessibilityLabel={`At bat: ${batter.batting_order}, ${name}${jerseySpoken}`}
              style={styles.headerTitle}>
              <ThemedText type="headlineSm" numberOfLines={1} style={[styles.headerName, { color: theme.onPrimaryFill }]}>
                {scorebookName(player)}
              </ThemedText>
              <ThemedText type="labelSm" numberOfLines={1} style={{ color: theme.primaryFixed }}>
                {subtitle}
              </ThemedText>
            </View>
          ),
          // Undo is always in view, in the header (D-84).
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Undo"
              accessibilityState={{ disabled: locked }}
              disabled={locked}
              onPress={onUndo}
              style={({ pressed }) => [
                styles.undo,
                { borderColor: theme.dividerOnPrimaryFill },
                (pressed || locked) && styles.dim,
              ]}>
              <MaterialIcons name="undo" size={18} color={theme.onPrimaryFill} aria-hidden />
              <ThemedText type="labelLg" style={{ color: theme.onPrimaryFill, fontWeight: '700' }}>
                Undo
              </ThemedText>
            </Pressable>
          ),
        }}
      />

      {/* The pinned situation strip: score, inning, bases and the pitcher's count. */}
      <View style={[styles.strip, { backgroundColor: theme.surfaceContainerHigh, borderBottomColor: theme.chalkLine }]}>
        <ThemedText type="headlineSm" style={styles.stripScore}>
          {`${short(teams?.awayTeam, 'Away')} ${state.score.away} · ${short(teams?.homeTeam, 'Home')} ${state.score.home}`}
        </ThemedText>
        {state.inning !== null && state.half !== null ? (
          <ThemedText
            type="labelSm"
            accessibilityLabel={`${state.half === 'top' ? 'Top' : 'Bottom'} of inning ${state.inning}`}>
            {`${state.half === 'top' ? '▲' : '▼'} ${formatHalfInning(state.inning, state.half)}`}
          </ThemedText>
        ) : null}
        <Diamond runners={state.runners} size="sm" />
        {state.pitcher ? (
          <ThemedText type="small" themeColor="onSurfaceVariant" accessibilityLabel={`Pitch count ${state.pitcher.pitches}`}>
            P <ThemedText type="smallBold">{String(state.pitcher.pitches)}</ThemedText>
          </ThemedText>
        ) : null}
      </View>

      <View style={styles.column}>
        <CountBeads balls={state.balls} strikes={state.strikes} fouls={state.fouls} outs={state.outs} />

        {count ? (
          <PitchCountBanner
            kind={count.kind}
            text={count.text}
            // A name-only side has no substitutions: nobody to bring in.
            onChangePitcher={
              teams && state.fielding_team_id !== null &&
              (state.fielding_team_id === teams.homeTeamId ? teams.homeNameOnly : teams.awayNameOnly)
                ? undefined
                : onChangePitcher
            }
            disabled={locked}
          />
        ) : null}

        {endText ? (
          <EndGameBanner
            text={endText}
            onEnd={() => confirmEnd(state)}
            disabled={locked}
            loading={endGame.isPending}
            error={endGame.isError ? scoringErrorText(endGame.error) : null}
          />
        ) : null}

        {banner ? <ResultBanner text={banner} /> : null}

        <View
          style={[
            styles.zoneCard,
            { backgroundColor: theme.surfaceContainerLowest, borderColor: theme.chalkLine, borderWidth: cardBorderWidth },
          ]}>
          <View style={styles.zoneHead}>
            <ThemedText type="labelSm" themeColor="onSurfaceVariant" style={styles.flex}>
              Location · optional
            </ThemedText>
            <ThemedText type="bodySm" themeColor="onSurfaceVariant">
              Catcher&apos;s view
            </ThemedText>
            {zone ? <ClearLink onPress={() => setZone(null)} disabled={locked} /> : <View style={styles.clearSpace} />}
          </View>
          <StrikeZone value={zone} onChange={setZone} bats={bats} />
        </View>

        {error ? <ErrorText>{error}</ErrorText> : null}

        <View style={styles.results}>
          <View style={styles.resultRow}>
            <OutcomeButton label="Ball" tone="ball" disabled={outcomesLocked} onPress={() => onOutcome('ball')} />
            <OutcomeButton
              label="Called strike"
              tone="strike"
              disabled={outcomesLocked}
              onPress={() => onOutcome('called_strike')}
            />
            <OutcomeButton
              label="Swinging strike"
              tone="strike"
              disabled={outcomesLocked}
              onPress={() => onOutcome('swinging_strike')}
            />
          </View>
          <View style={styles.resultRow}>
            <OutcomeButton label="Foul" tone="foul" disabled={outcomesLocked} onPress={() => onOutcome('foul')} />
            <OutcomeButton label="In play" tone="inPlay" wide disabled={outcomesLocked} onPress={onInPlay} />
          </View>
          <View style={styles.secondaryRow}>
            <SmallButton label="Hit by pitch" disabled={outcomesLocked} onPress={() => onFreeBase('hbp')} />
            <SmallButton
              label="Int. walk"
              accessibilityLabel="Intentional walk"
              disabled={outcomesLocked}
              onPress={() => onFreeBase('intentional_walk')}
            />
            <SmallButton label="Foul tip" disabled={outcomesLocked} onPress={() => onOutcome('foul_tip')} />
            <SmallButton label="Runners" disabled={locked || !hasRunners} onPress={onRunners} />
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}

function ResultBanner({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <View
      testID="result-banner"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.banner, { backgroundColor: theme.inverseSurface }]}>
      <ThemedText type="smallBold" style={[styles.centered, { color: theme.inverseOnSurface }]}>
        {text}
      </ThemedText>
    </View>
  );
}

function ClearLink({ onPress, disabled }: { onPress: () => void; disabled: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Clear location"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={styles.clear}>
      <ThemedText type="labelLg" style={{ color: theme.primary, fontWeight: '700' }}>
        Clear
      </ThemedText>
    </Pressable>
  );
}

/**
 * A main result, 72 pt tall, in the counter colors: Ball pine, the strikes clay, Foul a utility
 * button, In play `inverse-surface`. The word on each says what it records.
 */
function OutcomeButton({
  label,
  tone,
  onPress,
  disabled,
  wide,
}: {
  label: string;
  tone: 'ball' | 'strike' | 'foul' | 'inPlay';
  onPress: () => void;
  disabled: boolean;
  wide?: boolean;
}) {
  const theme = useTheme();
  const fill = {
    ball: { bg: theme.primaryContainer, ink: theme.onPrimaryFill },
    strike: { bg: theme.secondary, ink: theme.onSecondary },
    foul: { bg: theme.surfaceContainer, ink: theme.onSurface },
    inPlay: { bg: theme.inverseSurface, ink: theme.inverseOnSurface },
  }[tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.outcome,
        wide ? styles.wide : styles.narrow,
        { backgroundColor: fill.bg },
        tone === 'foul' && { borderWidth: 1, borderColor: theme.chalkLine },
        pressed && styles.pressed,
        disabled && styles.dim,
      ]}>
      <ThemedText style={[styles.outcomeText, { color: fill.ink }, tone === 'inPlay' && styles.inPlayText]}>
        {label}
      </ThemedText>
      {tone === 'inPlay' ? <MaterialIcons name="arrow-forward" size={22} color={fill.ink} aria-hidden /> : null}
    </Pressable>
  );
}

function SmallButton({
  label,
  accessibilityLabel,
  onPress,
  disabled,
}: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.small,
        { borderColor: theme.outline, backgroundColor: theme.surfaceContainerLowest },
        pressed && styles.pressed,
        disabled && styles.dim,
      ]}>
      {/* Two lines at most, centred, so every label fits a quarter of a phone. */}
      <ThemedText type="labelMd" numberOfLines={2} style={styles.smallText}>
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
  headerTitle: { maxWidth: 220 },
  headerName: { fontWeight: '700', lineHeight: 22 },
  undo: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: 12,
    borderRadius: Radius.default,
    borderWidth: 1,
    marginRight: Spacing.sm,
  },
  strip: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    borderBottomWidth: 1,
  },
  stripScore: { fontWeight: '700', fontSize: 15, fontVariant: ['tabular-nums'] },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: 12,
  },
  message: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  centered: { textAlign: 'center' },
  zoneCard: {
    flex: 1,
    minHeight: 160,
    borderRadius: Radius.lg,
    paddingTop: Spacing.xs,
    paddingBottom: 12,
    paddingHorizontal: Spacing.sm,
  },
  zoneHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingLeft: Spacing.sm },
  clear: { minHeight: 40, paddingHorizontal: Spacing.sm, justifyContent: 'center' },
  clearSpace: { width: 8, height: 40 },
  banner: { borderRadius: Radius.default, padding: Spacing.sm, minHeight: 36, justifyContent: 'center' },
  results: { gap: 12 },
  resultRow: { flexDirection: 'row', gap: 12 },
  secondaryRow: { flexDirection: 'row', gap: Spacing.sm },
  outcome: {
    height: OUTCOME_HEIGHT,
    borderRadius: Radius.default,
    paddingHorizontal: Spacing.xs,
    flexDirection: 'row',
    gap: Spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  narrow: { flex: 1 },
  wide: { flex: 2 },
  outcomeText: {
    fontFamily: FontFamily.display,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
  inPlayText: { fontSize: 20, lineHeight: 24 },
  small: {
    flex: 1,
    minHeight: MIN_TOUCH,
    borderRadius: Radius.default,
    borderWidth: 1,
    paddingHorizontal: Spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallText: { fontWeight: '700', textAlign: 'center', textTransform: 'none', letterSpacing: 0 },
  pressed: { transform: [{ translateY: 1 }], opacity: 0.92 },
  dim: { opacity: 0.5 },
});
