import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { scorebookName } from '@/components/BattingOrderList';
import { Field, landingWords, type FieldRunner } from '@/components/Field';
import { FieldingPicker } from '@/components/FieldingPicker';
import { ScoringGuard } from '@/components/role-ui';
import { RunnerRow } from '@/components/RunnerRow';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  BottomBar,
  ErrorText,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
  SectionLabel,
  StaleDataBanner,
} from '@/components/ui';
import { FontFamily, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';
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
import { useLeaveAfterPlay } from '@/lib/at-bat-flow';
import { goBackOr, useGoToOverview, useGoToPitch } from '@/lib/nav';

type ResultChoice = { result: Result; label: string; spoken: string };

/** The results in two groups (D-84): hits first, then outs and the rest. */
const HITS: readonly ResultChoice[] = [
  { result: 'single', label: '1B', spoken: 'Single' },
  { result: 'double', label: '2B', spoken: 'Double' },
  { result: 'triple', label: '3B', spoken: 'Triple' },
  { result: 'home_run', label: 'HR', spoken: 'Home run' },
];
const OUTS_AND_OTHER: readonly ResultChoice[] = [
  { result: 'groundout', label: 'Ground out', spoken: 'Ground out' },
  { result: 'flyout', label: 'Fly out', spoken: 'Fly out' },
  { result: 'fielders_choice', label: "Fielder's choice", spoken: "Fielder's choice" },
  { result: 'reached_on_error', label: 'Error', spoken: 'Reached on error' },
];
const RESULTS = [...HITS, ...OUTS_AND_OTHER];

const BALL_TYPES: readonly { type: BattedBallType; label: string; long: string }[] = [
  { type: 'ground', label: 'Ground', long: 'Ground ball' },
  { type: 'line', label: 'Line', long: 'Line drive' },
  { type: 'fly', label: 'Fly', long: 'Fly ball' },
  { type: 'popup', label: 'Pop up', long: 'Pop up' },
  { type: 'bunt', label: 'Bunt', long: 'Bunt' },
];

/** "Runners on 2nd and 3rd", "Runner on 1st", "Bases empty": where the play leaves runners. */
function basesWords(bases: number[]): string {
  if (bases.length === 0) return 'Bases empty';
  const names = bases.map((b) => ordinal(b));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${bases.length === 1 ? 'Runner' : 'Runners'} on ${list}`;
}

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
  const toOverview = useGoToOverview(id);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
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
        {/* Nothing to score: back to the overview, never another copy of it on the stack. */}
        <PrimaryButton label="Back to game" onPress={toOverview} />
      </View>
    );
  } else {
    stale = failed.length > 0;
    const batter = state.data.batter;
    title = `${scorebookName(players.data.get(batter.player_id))} · In play`;
    const s = state.data;
    const occupied = ([1, 2, 3] as const).filter((b) => s.runners[(['first', 'second', 'third'] as const)[b - 1]] !== null);
    subtitle = [
      s.inning !== null && s.half !== null ? formatHalfInning(s.inning, s.half) : null,
      `${s.outs} ${s.outs === 1 ? 'out' : 'outs'}`,
      basesWords([...occupied]),
    ]
      .filter(Boolean)
      .join(' · ');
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
      <View style={[styles.header, { backgroundColor: theme.primaryContainer, paddingTop: insets.top }]}>
        <View style={styles.headerRow}>
          <BackButton onPress={goBack} />
          <View style={styles.flex}>
            <ThemedText
              type="headlineSm"
              style={[styles.title, { color: theme.onPrimaryFill }]}
              numberOfLines={1}
              accessibilityRole="header">
              {title}
            </ThemedText>
            {subtitle ? (
              <ThemedText type="labelSm" numberOfLines={1} style={{ color: theme.primaryFixed }}>
                {subtitle}
              </ThemedText>
            ) : null}
          </View>
        </View>
      </View>
      <View style={styles.column}>
        {/* Always this slot, so showing the notice never remounts the form below. */}
        {stale ? (
          <View style={styles.staleRow}>
            <StaleDataBanner onRetry={retry} />
          </View>
        ) : null}
        {body}
      </View>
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
  const toOverview = useGoToOverview(gameId);
  const toPitch = useGoToPitch(gameId);
  const leaveAfterPlay = useLeaveAfterPlay(gameId);
  const theme = useTheme();
  const { cardBorderWidth } = useElevation();
  const recordBallInPlay = useRecordBallInPlay(gameId);

  const [result, setResult] = useState<Result | null>(null);
  const [ballTypeChoice, setBallTypeChoice] = useState<BattedBallType | null>(null);
  const [landing, setLanding] = useState<FieldPoint | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [advances, setAdvances] = useState<Advance[]>([]);
  // Fielders in tap order (an out) or the one who erred; cleared with the result.
  const [fielders, setFielders] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pickingType, setPickingType] = useState(false);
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
        // The cache already holds the new state. The same half goes on: back to the pitch screen
        // for the next batter. A side change or end-of-game prompt goes to the overview (two
        // screens up). Either way the sent draft's screen is dropped, so Back never reopens it.
        onSuccess: (next: GameState) => leaveAfterPlay(state, next, toPitch),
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

  if (sendFailed && state.version !== draftVersion) {
    return (
      <View style={styles.message}>
        <ThemedText type="subtitle" style={styles.centered}>
          This at-bat changed while it was being sent. It may already be recorded.
        </ThemedText>
        {/* The at-bat may be recorded: back to the overview, never back into the draft. */}
        <PrimaryButton label="Back to game" onPress={toOverview} />
        <SecondaryButton label="Start over" onPress={onStartOver} />
      </View>
    );
  }

  const fromWords = (advance: Advance) => (advance.from_base === 0 ? 'batter' : `from ${ordinal(advance.from_base)}`);
  const tag = (runnerId: string) => {
    const info = players.get(runnerId);
    return info?.jersey ? `#${info.jersey}` : shortPlayerName(info?.name);
  };
  const visibleName = (runnerId: string) => {
    const info = players.get(runnerId);
    const last = info?.name.split(' ').slice(-1)[0] ?? 'Unknown';
    return info?.jersey ? `#${info.jersey} ${last}` : shortPlayerName(info?.name);
  };

  // Where the play leaves runners, as edited: drawn on the field and summed up in the bar.
  const ending = (built?.advances ?? advances).filter((a) => !a.is_out && a.to_base !== null && a.to_base >= 1 && a.to_base <= 3);
  const fieldRunners: FieldRunner[] = result
    ? ending.map((a) => ({ base: a.to_base as 1 | 2 | 3, label: tag(a.runner_id) }))
    : [];
  const chosen = RESULTS.find((r) => r.result === result);
  const where = landingWords(landing);
  const summary = chosen
    ? `${built?.result === 'sac_fly' ? 'Sac fly' : chosen.spoken}${where ? ` to ${where}` : ''}`
    : 'No result yet';
  const detail = blocker
    ? blocker
    : built
      ? [`${built.rbi} RBI`, basesWords([...new Set(ending.map((a) => a.to_base as number))].sort()), outsOnPlay > 0 ? `${outsOnPlay} out${outsOnPlay === 1 ? '' : 's'} on the play` : null]
          .filter(Boolean)
          .join(' · ')
      : '';
  const ballTypeLong = BALL_TYPES.find((b) => b.type === ballType)?.long ?? 'Ball type';

  const resultGroup = (title: string, items: readonly ResultChoice[], display: boolean) => (
    <View style={styles.group}>
      <SectionLabel>{title}</SectionLabel>
      <View style={styles.grid}>
        {items.map((r) => (
          <ChoiceButton
            key={r.result}
            label={r.label}
            accessibilityLabel={r.spoken}
            selected={result === r.result}
            disabled={pending}
            onPress={() => selectResult(r.result)}
            display={display}
          />
        ))}
      </View>
    </View>
  );

  return (
    <View style={styles.flex}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        {/* Where the ball went comes first: it is what the scorer saw first (D-141). */}
        <View style={[styles.fieldCard, { backgroundColor: theme.surfaceContainerLowest, borderColor: theme.chalkLine, borderWidth: cardBorderWidth }]}>
          <View style={styles.fieldHead}>
            <SectionLabel>Where did it go</SectionLabel>
            <View style={styles.flex} />
            {result ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Ball type: ${ballTypeLong}. Change`}
                accessibilityState={{ expanded: pickingType, disabled: pending }}
                disabled={pending}
                hitSlop={8}
                onPress={() => setPickingType((open) => !open)}
                style={[styles.typeChip, { borderColor: theme.tertiaryContainer, backgroundColor: theme.surfaceContainerLowest }]}>
                <ThemedText style={styles.typeChipText}>{ballTypeLong}</ThemedText>
                <MaterialIcons name={pickingType ? 'expand-less' : 'expand-more'} size={16} color={theme.onSurfaceVariant} aria-hidden />
              </Pressable>
            ) : null}
            <TextLink
              label={skipped ? 'Add location' : 'Skip location'}
              text={skipped ? 'Add' : 'Skip'}
              disabled={pending}
              onPress={() => {
                setSendFailed(false);
                setSkipped(!skipped);
                setLanding(null);
              }}
            />
          </View>
          {pickingType && result ? (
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
                  radio
                  compact
                />
              ))}
            </View>
          ) : null}
          {skipped ? (
            <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.skipped}>
              Location skipped.
            </ThemedText>
          ) : (
            <View style={styles.fieldBox}>
              <Field
                value={landing}
                runners={fieldRunners}
                onChange={(next) => {
                  if (pending) return;
                  setSendFailed(false);
                  setLanding(next);
                  setSkipped(false);
                }}
              />
            </View>
          )}
        </View>

        {resultGroup('Hits', HITS, true)}
        {resultGroup('Outs and other', OUTS_AND_OTHER, false)}

        <View style={styles.group}>
          <SectionLabel>{chosen ? `Runners · filled in for ${articled(chosen.spoken)}` : 'Runners'}</SectionLabel>
          {result ? (
            advances.map((advance, i) => (
              <RunnerRow
                key={advance.runner_id}
                label={labelFor(advance)}
                name={visibleName(advance.runner_id)}
                from={fromWords(advance)}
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
      </ScrollView>

      {/* The pinned bar: what will be recorded, next to Confirm. */}
      <BottomBar style={styles.bar}>
        <View style={styles.summary}>
          <ThemedText type="headlineSm" numberOfLines={1} style={styles.summaryTitle}>
            {summary}
          </ThemedText>
          {detail ? (
            <ThemedText type="bodySm" themeColor="onSurfaceVariant" numberOfLines={2} accessibilityLiveRegion="polite">
              {detail}
            </ThemedText>
          ) : null}
        </View>
        <View style={styles.confirm}>
          <PrimaryButton
            label="Confirm"
            accessibilityLabel="Confirm at-bat"
            large
            onPress={confirm}
            disabled={blocker !== null}
            loading={pending}
          />
        </View>
      </BottomBar>
    </View>
  );
}

/** "a double", "an error": the result as the runners note says it. */
function articled(spoken: string): string {
  const word = spoken.toLowerCase();
  return /^[aeiou]/.test(word) ? `an ${word}` : `a ${word}`;
}

function BackButton({ onPress }: { onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [styles.back, pressed && styles.dim]}>
      <MaterialIcons name="arrow-back" size={24} color={theme.onPrimaryFill} aria-hidden />
    </Pressable>
  );
}

function TextLink({
  label,
  text,
  onPress,
  disabled,
}: {
  label: string;
  text?: string;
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
      hitSlop={4}
      onPress={onPress}
      style={styles.link}>
      <ThemedText type="labelLg" style={{ color: theme.primary, fontWeight: '700' }}>
        {text ?? label}
      </ThemedText>
    </Pressable>
  );
}

/** A single choice. The selected one is pine, bold and carries a check mark, not just a colour. */
function ChoiceButton({
  label,
  accessibilityLabel,
  selected,
  disabled,
  onPress,
  radio,
  display,
  compact,
}: {
  label: string;
  accessibilityLabel: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
  radio?: boolean;
  /** Outfit at 18 pt, for the short hit codes (1B, 2B…). */
  display?: boolean;
  compact?: boolean;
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
        compact && styles.compactChoice,
        selected
          ? { backgroundColor: theme.primaryContainer, borderColor: theme.primaryContainer, borderWidth: 1.5 }
          : { backgroundColor: theme.surfaceContainerLowest, borderColor: theme.outline },
        pressed && styles.pressed,
        disabled && styles.dim,
      ]}>
      {selected ? <MaterialIcons name="check" size={display ? 18 : 14} color={theme.onPrimaryFill} aria-hidden /> : null}
      <ThemedText
        numberOfLines={2}
        style={[
          display ? styles.displayText : styles.choiceText,
          { color: selected ? theme.onPrimaryFill : theme.onSurface, fontWeight: selected ? '800' : '700' },
        ]}>
        {label}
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
  },
  staleRow: { paddingHorizontal: Spacing.md, paddingTop: Spacing.sm },
  form: { padding: Spacing.md, gap: 12 },
  message: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  centered: { textAlign: 'center' },
  header: { width: '100%' },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, minHeight: 56, paddingHorizontal: Spacing.sm },
  title: { fontWeight: '700', lineHeight: 22 },
  back: { minHeight: MIN_TOUCH, minWidth: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  group: { gap: Spacing.sm },
  grid: { flexDirection: 'row', gap: Spacing.sm },
  fieldCard: { borderRadius: Radius.lg, overflow: 'hidden' },
  fieldHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, minHeight: 44, paddingLeft: Spacing.md, paddingRight: Spacing.xs },
  typeChip: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingLeft: 12,
    paddingRight: Spacing.sm,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  typeChipText: {
    fontFamily: FontFamily.display,
    fontWeight: '600',
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.48,
    textTransform: 'uppercase',
  },
  link: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  ballChoices: { flexDirection: 'row', gap: Spacing.xs, paddingHorizontal: Spacing.sm, paddingBottom: Spacing.sm },
  fieldBox: { height: 200 },
  skipped: { paddingHorizontal: Spacing.md, paddingBottom: 12 },
  choice: {
    flex: 1,
    minHeight: 52,
    minWidth: MIN_TOUCH,
    flexDirection: 'row',
    gap: Spacing.xs,
    borderRadius: Radius.default,
    borderWidth: 1,
    paddingHorizontal: Spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactChoice: { minHeight: MIN_TOUCH },
  displayText: { fontFamily: FontFamily.display, fontSize: 18, lineHeight: 22, textAlign: 'center' },
  choiceText: { fontSize: 13, lineHeight: 16, textAlign: 'center' },
  bar: { maxWidth: MaxContentWidth, width: '100%', alignSelf: 'center' },
  summary: { flex: 1, minWidth: 0, gap: 2 },
  summaryTitle: { fontWeight: '700', lineHeight: 22 },
  confirm: { minWidth: 120 },
  pressed: { transform: [{ translateY: 1 }], opacity: 0.92 },
  dim: { opacity: 0.5 },
});
