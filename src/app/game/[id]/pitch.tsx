import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CountBadge } from '@/components/CountBadge';
import { EndGameBanner, END_GAME_BLOCKED, useEndGameFlow } from '@/components/EndGameBanner';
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
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  useGameState,
  useGameTeams,
  usePlayerMap,
  useRecordFreeBase,
  useRecordPitch,
  useUndoLast,
  type FreeBaseKind,
  type PitchOutcome,
  type PitchZone,
} from '@/lib/game-api';
import { formatHalfInning, isMidAtBat, type GameState, type PlayerInfo } from '@/lib/game-state';
import { friendlyLoadError } from '@/lib/friendly-error';
import { endPromptCopy, pitchBanner } from '@/lib/pitch-rules';
import { LOAD_GAME_ERROR, scoringErrorText } from '@/lib/scoring-errors';

/** How long the result banner stays up before returning to the overview. */
export const RESULT_BANNER_MS = 900;
const OUTCOME_HEIGHT = 56;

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
  teams: { homeName: string; awayName: string } | null;
}) {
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

  const goToOverview = () => {
    if (router.canGoBack()) router.back();
    else router.replace(`/game/${gameId}` as Href);
  };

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
        <ThemedText themeColor="textSecondary" style={styles.centered}>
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
  const jersey = player?.jersey ? ` #${player.jersey}` : '';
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
          leaveTimer.current = setTimeout(goToOverview, RESULT_BANNER_MS);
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
  const midAtBat = isMidAtBat(state);

  const hasRunners = state.runners.first !== null || state.runners.second !== null || state.runners.third !== null;
  const onRunners = () => {
    if (busy.current || locked || !hasRunners) return;
    router.push({ pathname: '/game/[id]/runners', params: { id: gameId } } as unknown as Href);
  };

  return (
    <SafeAreaView edges={['bottom']} style={styles.flex}>
      <View style={styles.column}>
        <View style={styles.header}>
          <View style={styles.batter}>
            <ThemedText type="smallBold" themeColor="textSecondary">
              {state.inning !== null && state.half !== null
                ? `${state.half === 'top' ? '▲' : '▼'} ${formatHalfInning(state.inning, state.half)} · `
                : ''}
              {state.outs} {state.outs === 1 ? 'out' : 'outs'}
            </ThemedText>
            <ThemedText
              style={styles.batterName}
              numberOfLines={1}
              accessibilityLabel={`At bat: ${batter.batting_order}, ${name}${jerseySpoken}`}>
              {batter.batting_order}. {name}
              {jersey}
            </ThemedText>
          </View>
          <CountBadge balls={state.balls} strikes={state.strikes} fouls={state.fouls} />
        </View>

        {count ? (
          <PitchCountBanner
            kind={count.kind}
            text={count.text}
            onChangePitcher={onChangePitcher}
            disabled={locked}
          />
        ) : null}

        {endText ? (
          <EndGameBanner
            text={endText}
            onEnd={() => confirmEnd(state)}
            disabled={midAtBat || locked}
            loading={endGame.isPending}
            blockedHint={midAtBat ? END_GAME_BLOCKED : null}
            error={endGame.isError ? scoringErrorText(endGame.error) : null}
          />
        ) : null}

        {banner ? (
          <ResultBanner text={banner} />
        ) : (
          <View style={styles.hintRow}>
            <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
              Optional: tap the zone first, then choose the result.
            </ThemedText>
            {zone ? <ClearLink onPress={() => setZone(null)} disabled={locked} /> : null}
          </View>
        )}

        <StrikeZone value={zone} onChange={setZone} />

        {error ? <ErrorText>{error}</ErrorText> : null}

        <View style={styles.grid}>
          <OutcomeButton
            label="Ball"
            tone="ball"
            disabled={outcomesLocked}
            onPress={() => onOutcome('ball')}
          />
          <OutcomeButton
            label="Called strike"
            tone="strike"
            disabled={outcomesLocked}
            onPress={() => onOutcome('called_strike')}
          />
          <OutcomeButton
            label="Swing and miss"
            tone="strike"
            disabled={outcomesLocked}
            onPress={() => onOutcome('swinging_strike')}
          />
          <OutcomeButton label="Foul" tone="foul" disabled={outcomesLocked} onPress={() => onOutcome('foul')} />
        </View>

        <OutcomeButton label="In play" tone="primary" disabled={outcomesLocked} onPress={onInPlay} />

        <View style={styles.bottomRow}>
          <SmallButton label="Undo" disabled={locked} onPress={onUndo} />
          <SmallButton label="Hit by pitch" disabled={outcomesLocked} onPress={() => onFreeBase('hbp')} />
          <SmallButton
            label="Intentional walk"
            disabled={outcomesLocked}
            onPress={() => onFreeBase('intentional_walk')}
          />
        </View>
        <View style={styles.bottomRow}>
          <SmallButton label="Foul tip" disabled={outcomesLocked} onPress={() => onOutcome('foul_tip')} />
          <SmallButton label="Runners…" disabled={locked || !hasRunners} onPress={onRunners} />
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
      style={[styles.banner, { backgroundColor: theme.backgroundSelected }]}>
      <ThemedText type="smallBold" style={styles.centered}>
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
      hitSlop={8}
      onPress={onPress}
      style={styles.clear}>
      <ThemedText type="smallBold" style={{ color: theme.accent }}>
        Clear
      </ThemedText>
    </Pressable>
  );
}

function OutcomeButton({
  label,
  tone,
  onPress,
  disabled,
}: {
  label: string;
  tone: 'ball' | 'strike' | 'foul' | 'primary';
  onPress: () => void;
  disabled: boolean;
}) {
  const theme = useTheme();
  const primary = tone === 'primary';
  const color = tone === 'ball' ? theme.ball : tone === 'strike' ? theme.strike : theme.textSecondary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.outcome,
        primary
          ? { backgroundColor: theme.accent }
          : { backgroundColor: theme.backgroundElement, borderColor: color, borderWidth: 2 },
        !primary && styles.gridCell,
        (pressed || disabled) && styles.dim,
      ]}>
      <ThemedText style={[styles.outcomeText, primary && styles.primaryText]}>{label}</ThemedText>
    </Pressable>
  );
}

function SmallButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.small,
        { borderColor: theme.accent },
        (pressed || disabled) && styles.dim,
      ]}>
      {/* Two lines at most, centred: "Intentional walk" does not fit one line on a phone. */}
      <ThemedText
        numberOfLines={2}
        style={{ color: theme.accent, fontWeight: '600', textAlign: 'center' }}>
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
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
  },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
    gap: Spacing.two,
  },
  message: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    padding: Spacing.four,
  },
  centered: { textAlign: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  batter: { flex: 1 },
  batterName: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 28 },
  clear: { minHeight: 28, justifyContent: 'center' },
  banner: { borderRadius: Spacing.two, padding: Spacing.two, minHeight: 28, justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  gridCell: { flexBasis: '47%', flexGrow: 1 },
  outcome: {
    minHeight: OUTCOME_HEIGHT,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outcomeText: { fontSize: 17, fontWeight: '700' },
  primaryText: { color: '#ffffff' },
  bottomRow: { flexDirection: 'row', gap: Spacing.two },
  small: {
    flex: 1,
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.two,
    borderWidth: 2,
    paddingHorizontal: Spacing.one,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dim: { opacity: 0.5 },
});
