import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Field } from '@/components/Field';
import { FieldingPicker } from '@/components/FieldingPicker';
import { ScoringGuard } from '@/components/role-ui';
import { RunnerRow } from '@/components/RunnerRow';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  ErrorText,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
  StaleDataBanner,
} from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  advancesProblem,
  buildAtBat,
  suggestAdvances,
  type Advance,
  type Result,
} from '@/lib/advances';
import type { FieldPoint } from '@/lib/coords';
import { creditsForSequence, errorCredit, type FieldingCredit } from '@/lib/fielding';
import {
  useGameState,
  usePlayerMap,
  useRecordBallInPlay,
  type BattedBallType,
  type PitchZone,
} from '@/lib/game-api';
import { formatHalfInning, ordinal, type GameState, type LineupSpot, type PlayerInfo } from '@/lib/game-state';
import { friendlyLoadError } from '@/lib/friendly-error';
import { shortPlayerName } from '@/lib/format';
import { LOAD_GAME_ERROR, scoringErrorText } from '@/lib/scoring-errors';
import { goBackOr } from '@/lib/nav';

const RESULTS: readonly { result: Result; label: string; spoken: string }[] = [
  { result: 'single', label: '1B', spoken: 'Single' },
  { result: 'double', label: '2B', spoken: 'Double' },
  { result: 'triple', label: '3B', spoken: 'Triple' },
  { result: 'home_run', label: 'HR', spoken: 'Home run' },
  { result: 'groundout', label: 'Ground out', spoken: 'Ground out' },
  { result: 'flyout', label: 'Fly out', spoken: 'Fly out' },
  { result: 'reached_on_error', label: 'Error', spoken: 'Reached on error' },
  { result: 'fielders_choice', label: "Fielder's choice", spoken: "Fielder's choice" },
];

const BALL_TYPES: readonly { type: BattedBallType; label: string }[] = [
  { type: 'ground', label: 'Ground' },
  { type: 'line', label: 'Line' },
  { type: 'fly', label: 'Fly' },
  { type: 'popup', label: 'Pop up' },
  { type: 'bunt', label: 'Bunt' },
];

/** The ball type a result most likely means; the scorer can override it. */
const DEFAULT_BALL_TYPE: Record<Result, BattedBallType> = {
  single: 'ground',
  double: 'line',
  triple: 'line',
  home_run: 'fly',
  groundout: 'ground',
  flyout: 'fly',
  reached_on_error: 'ground',
  fielders_choice: 'ground',
};

function numberParam(value: string | string[] | undefined): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function InPlayContent() {
  const params = useLocalSearchParams<{ id: string; zone_x?: string; zone_y?: string }>();
  const id = params.id;
  const router = useRouter();
  const state = useGameState(id);
  const players = usePlayerMap(id);
  // Bumped by "Start over": the form remounts with a fresh draft and the current version.
  const [formKey, setFormKey] = useState(0);

  // Both coordinates, or neither: a half-marked pitch location is not a location.
  const zoneX = numberParam(params.zone_x);
  const zoneY = numberParam(params.zone_y);
  const zone: PitchZone | null = zoneX !== null && zoneY !== null ? { zone_x: zoneX, zone_y: zoneY } : null;

  // Back writes nothing: it only returns to the pitch screen.
  const goBack = () => {
    goBackOr(router, `/game/${id}/pitch` as Href);
  };

  // A failed refetch with data still in hand keeps the form, and the scorer's draft in it
  // (result, location, ball type, runner rows); only a query with nothing to show is fatal.
  const failed = [state, players].filter((q) => q.isError);
  const retry = () => failed.forEach((q) => void q.refetch());

  let title = 'Ball in play';
  let subtitle: string | null = null;
  let stale = false;
  let body;
  if (state.isPending || players.isPending) {
    body = <LoadingState />;
  } else if (!state.data || !players.data) {
    body = <ListError message={friendlyLoadError(failed.find((q) => q.error)?.error, LOAD_GAME_ERROR)} onRetry={retry} />;
  } else if (state.data.status !== 'in_progress' || !state.data.batter) {
    body = (
      <View style={styles.message}>
        <ThemedText type="subtitle" style={styles.centered}>
          Nothing to score
        </ThemedText>
        <ThemedText themeColor="onSurfaceVariant" style={styles.centered}>
          {state.data.status === 'in_progress'
            ? 'There is no batter up right now.'
            : 'This game is not in progress, so no at-bat can be recorded.'}
        </ThemedText>
        {/* Nothing to score: dismissTo returns to the overview instead of stacking another copy of it. */}
        <PrimaryButton label="Back to game" onPress={() => router.dismissTo(`/game/${id}` as Href)} />
      </View>
    );
  } else {
    stale = failed.length > 0;
    const batter = state.data.batter;
    title = `${batter.batting_order}. ${players.data.get(batter.player_id)?.name ?? 'Unknown player'}`;
    const s = state.data;
    subtitle =
      (s.inning !== null && s.half !== null ? `${formatHalfInning(s.inning, s.half)} · ` : '') +
      `${s.outs} ${s.outs === 1 ? 'out' : 'outs'}`;
    body = (
      <InPlayForm
        key={formKey}
        gameId={id}
        state={s}
        batter={batter}
        players={players.data}
        zone={zone}
        onStartOver={() => setFormKey((k) => k + 1)}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <SafeAreaView style={styles.flex}>
        <View style={styles.column}>
          <View style={styles.header}>
            <BackButton onPress={goBack} />
            <View style={styles.flex}>
              {subtitle ? (
                <ThemedText type="smallBold" themeColor="onSurfaceVariant" numberOfLines={1}>
                  {subtitle}
                </ThemedText>
              ) : null}
              <ThemedText style={styles.title} numberOfLines={1} accessibilityRole="header">
                {title}
              </ThemedText>
            </View>
          </View>
          {/* Always this slot, so showing the notice never remounts the form below. */}
          {stale ? <StaleDataBanner onRetry={retry} /> : null}
          {body}
        </View>
      </SafeAreaView>
    </ThemedView>
  );
}

/** Opened without scoring rights (a deep link), this shows a read-only notice, not the controls. */
export default function InPlayScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <ScoringGuard gameId={id}>
      <InPlayContent />
    </ScoringGuard>
  );
}

function InPlayForm({
  gameId,
  state,
  batter,
  players,
  zone,
  onStartOver,
}: {
  gameId: string;
  state: GameState;
  batter: LineupSpot;
  players: ReadonlyMap<string, PlayerInfo>;
  zone: PitchZone | null;
  onStartOver: () => void;
}) {
  const router = useRouter();
  const recordBallInPlay = useRecordBallInPlay(gameId);

  const [result, setResult] = useState<Result | null>(null);
  const [ballTypeChoice, setBallTypeChoice] = useState<BattedBallType | null>(null);
  const [landing, setLanding] = useState<FieldPoint | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [advances, setAdvances] = useState<Advance[]>([]);
  // Fielders in tap order (an out) or the one who erred; cleared with the result.
  const [fielders, setFielders] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The game version this draft began from. It is what a write is checked against, and it never
  // follows the cache: a draft built on an old at-bat must not be sent against a newer one.
  const [draftVersion] = useState(state.version);
  const [sendFailed, setSendFailed] = useState(false);
  // Set synchronously so a second press in the same tick cannot start a second request.
  const busy = useRef(false);

  const ballType = ballTypeChoice ?? (result ? DEFAULT_BALL_TYPE[result] : null);
  const pending = recordBallInPlay.isPending;

  // Choosing a different result re-runs the suggestion; edits persist until the next change.
  const selectResult = (next: Result) => {
    if (next === result) return;
    setSendFailed(false);
    setResult(next);
    setFielders([]);
    setAdvances(suggestAdvances(next, state.runners, batter.player_id));
  };

  const setAdvance = (index: number, next: Advance) => {
    setSendFailed(false);
    setAdvances((rows) => rows.map((row, i) => (i === index ? next : row)));
  };

  const labelFor = (advance: Advance): string => {
    const name = shortPlayerName(players.get(advance.runner_id)?.name);
    return advance.from_base === 0 ? `Batter: ${name}` : `On ${ordinal(advance.from_base)}: ${name}`;
  };

  // What would be sent. The rows are checked as edited (so the scorer sees the cause) and
  // again after the third-out rule, so a problem is a message here, never a server error.
  const built = result && ballType ? buildAtBat(result, advances, state.outs, ballType) : null;
  const problem = built
    ? (advancesProblem(advances, state.outs) ?? advancesProblem(built.advances, state.outs))
    : null;
  const outsOnPlay = built ? built.advances.filter((a) => a.is_out).length : 0;
  const onError = result === 'reached_on_error';
  const sequence = creditsForSequence(fielders, outsOnPlay);
  const fielding: FieldingCredit[] | null = onError
    ? fielders.length > 0
      ? [errorCredit(fielders[0])]
      : null
    : sequence.length > 0
      ? sequence
      : null;
  const blocker = !result
    ? 'Choose a result.'
    : !landing && !skipped
      ? 'Tap the field to mark where the ball was hit, or skip the location.'
      : onError && fielders.length === 0
        ? 'Choose who made the error.'
        : problem;

  const confirm = () => {
    if (busy.current || pending || blocker !== null || !result || !ballType || !built) return;
    busy.current = true;
    setError(null);
    // A new attempt: whatever an earlier failed send left behind no longer speaks for this one.
    setSendFailed(false);
    recordBallInPlay.mutate(
      {
        play: {
          result: built.result,
          battedBallType: ballType,
          zone,
          landing,
          advances: built.advances,
          rbi: built.rbi,
          fielding,
        },
        expectedVersion: draftVersion,
      },
      {
        // The cache already holds the new state; dismissTo returns to the overview (two screens up)
        // and drops the scored at-bat's screens, so Back never reopens a sent draft.
        onSuccess: () => router.dismissTo(`/game/${gameId}` as Href),
        // The failed write has refetched the game by now (see useStateMutation): if the version
        // moved, the at-bat may be recorded and the draft is not sent again.
        onError: (e: Error) => {
          setSendFailed(true);
          setError(scoringErrorText(e));
        },
        onSettled: () => {
          busy.current = false;
        },
      }
    );
  };

  // Room for the batter plus every occupied base, so choosing a result does not shift the layout.
  const rowCount = 1 + [state.runners.first, state.runners.second, state.runners.third].filter(Boolean).length;

  if (sendFailed && state.version !== draftVersion) {
    return (
      <View style={styles.message}>
        <ThemedText type="subtitle" style={styles.centered}>
          This at-bat changed while it was being sent. It may already be recorded.
        </ThemedText>
        {/* The at-bat may be recorded: dismissTo returns to the overview, never back into the draft. */}
        <PrimaryButton label="Back to game" onPress={() => router.dismissTo(`/game/${gameId}` as Href)} />
        <SecondaryButton label="Start over" onPress={onStartOver} />
      </View>
    );
  }

  return (
    <View style={styles.form}>
      <View style={styles.sectionHeader}>
        <ThemedText type="smallBold" themeColor="onSurfaceVariant" style={styles.flex}>
          Where did it go
        </ThemedText>
        <TextLink
          label={skipped ? 'Add location' : 'Skip location'}
          disabled={pending}
          onPress={() => {
            setSendFailed(false);
            setSkipped(!skipped);
            setLanding(null);
          }}
        />
      </View>

      <Field
        value={landing}
        onChange={(next) => {
          if (pending) return;
          setSendFailed(false);
          setLanding(next);
          setSkipped(false);
        }}
      />

      <ThemedText type="smallBold" themeColor="onSurfaceVariant">
        Result
      </ThemedText>
      <View style={styles.grid}>
        {RESULTS.map((r) => (
          <ChoiceButton
            key={r.result}
            label={r.label}
            accessibilityLabel={r.spoken}
            selected={result === r.result}
            disabled={pending}
            onPress={() => selectResult(r.result)}
            style={styles.resultCell}
          />
        ))}
      </View>

      <View style={styles.ballRow}>
        <ThemedText type="smallBold" themeColor="onSurfaceVariant" style={styles.ballLabel}>
          Ball type
        </ThemedText>
        <View style={styles.ballChoices} accessibilityRole="radiogroup" accessibilityLabel="Ball type">
          {BALL_TYPES.map((b) => (
            <ChoiceButton
              key={b.type}
              label={b.label}
              accessibilityLabel={`Ball type ${b.label}`}
              selected={ballType === b.type}
              disabled={pending}
              onPress={() => {
                setSendFailed(false);
                setBallTypeChoice(b.type);
              }}
              style={styles.ballCell}
              radio
            />
          ))}
        </View>
      </View>

      <ThemedText type="smallBold" themeColor="onSurfaceVariant">
        Runners
      </ThemedText>
      <View style={[styles.runners, { minHeight: rowCount * MIN_TOUCH + (rowCount - 1) * Spacing.xs }]}>
        {result ? (
          advances.map((advance, i) => (
            <RunnerRow
              key={advance.runner_id}
              label={labelFor(advance)}
              advance={advance}
              onChange={(next) => setAdvance(i, next)}
            />
          ))
        ) : (
          <ThemedText type="small" themeColor="onSurfaceVariant">
            Choose a result and the runners are filled in for you. Change any that moved differently.
          </ThemedText>
        )}
      </View>

      {onError || outsOnPlay > 0 ? (
        <FieldingPicker
          title={onError ? 'Error by' : 'Fielded by'}
          mode={onError ? 'single' : 'sequence'}
          value={fielders}
          disabled={pending}
          onChange={(next) => {
            setSendFailed(false);
            setFielders(next);
          }}
        />
      ) : null}

      {error ? <ErrorText>{error}</ErrorText> : null}
      {built?.result === 'sac_fly' ? (
        <ThemedText type="smallBold" testID="sac-fly-note" accessibilityLiveRegion="polite">
          Sac fly
        </ThemedText>
      ) : null}
      {blocker ? (
        <ThemedText type="small" themeColor="onSurfaceVariant" accessibilityLiveRegion="polite">
          {blocker}
        </ThemedText>
      ) : null}
      <PrimaryButton
        label="Confirm at-bat"
        onPress={confirm}
        disabled={blocker !== null}
        loading={pending}
      />
    </View>
  );
}

function BackButton({ onPress }: { onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.back, pressed && styles.dim]}>
      <ThemedText style={{ color: theme.primaryContainer, fontSize: 17, fontWeight: '600' }}>‹ Back</ThemedText>
    </Pressable>
  );
}

function TextLink({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={styles.link}>
      <ThemedText type="smallBold" style={{ color: theme.primaryContainer }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

/** A single choice. The selected one is filled, bold and carries a check mark, not just a colour. */
function ChoiceButton({
  label,
  accessibilityLabel,
  selected,
  disabled,
  onPress,
  style,
  radio,
}: {
  label: string;
  accessibilityLabel: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
  style: object;
  radio?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole={radio ? 'radio' : 'button'}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        style,
        {
          backgroundColor: selected ? theme.primaryContainer : theme.surfaceContainer,
          borderColor: selected ? theme.primaryContainer : theme.surfaceContainerHighest,
        },
        (pressed || disabled) && styles.dim,
      ]}>
      <ThemedText
        numberOfLines={2}
        style={[
          styles.choiceText,
          { color: selected ? theme.onPrimaryFill : theme.onSurface, fontWeight: selected ? '800' : '500' },
          selected && styles.underline,
        ]}>
        {selected ? `✓ ${label}` : label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.md,
    gap: Spacing.xs,
  },
  form: { flex: 1, gap: Spacing.sm, paddingBottom: Spacing.sm },
  message: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  centered: { textAlign: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, minHeight: MIN_TOUCH },
  title: { fontSize: 18, lineHeight: 22, fontWeight: '700' },
  back: { minHeight: MIN_TOUCH, minWidth: MIN_TOUCH, justifyContent: 'center' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, minHeight: 28 },
  link: { minHeight: 28, justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
  resultCell: { flexBasis: '23%', flexGrow: 1 },
  ballRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  ballLabel: { width: 60 },
  ballChoices: { flex: 1, flexDirection: 'row', gap: Spacing.xs },
  ballCell: { flex: 1 },
  choice: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    borderRadius: Spacing.sm,
    borderWidth: 1,
    paddingHorizontal: Spacing.xxs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceText: { fontSize: 13, lineHeight: 16, textAlign: 'center' },
  underline: { textDecorationLine: 'underline' },
  runners: { gap: Spacing.xs },
  dim: { opacity: 0.5 },
});
