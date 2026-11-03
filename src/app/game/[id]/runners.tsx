import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { FieldingPicker } from '@/components/FieldingPicker';
import { RunnerRow } from '@/components/RunnerRow';
import { ScoringGuard } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
  StaleDataBanner,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Advance } from '@/lib/advances';
import { creditsForSequence, errorCredit, type FieldingCredit } from '@/lib/fielding';
import { shortPlayerName } from '@/lib/format';
import { friendlyLoadError } from '@/lib/friendly-error';
import { useGameState, usePlayerMap, useRecordRunnerEvent } from '@/lib/game-api';
import { formatHalfInning, ordinal, type GameState, type PlayerInfo } from '@/lib/game-state';
import {
  movesFromRows,
  RUNNER_EVENT_KINDS,
  runnerEventProblem,
  runnerRows,
  suggestRunnerMoves,
  type RunnerEventKind,
} from '@/lib/runner-events';
import { LOAD_GAME_ERROR, scoringErrorText } from '@/lib/scoring-errors';
import { goBackOr } from '@/lib/nav';

function RunnersContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const state = useGameState(id);
  const players = usePlayerMap(id);
  // Bumped by "Start over": the sheet remounts with the current runners and version.
  const [formKey, setFormKey] = useState(0);

  // Back to wherever the sheet was opened from: the pitch screen.
  const goBack = () => {
    goBackOr(router, `/game/${id}/pitch` as Href);
  };

  // A failed refetch with data still in hand keeps the sheet (and what the scorer picked); only a
  // query with nothing to show is an error page.
  const failed = [state, players].filter((q) => q.isError);
  const retry = () => failed.forEach((q) => void q.refetch());

  let body;
  let stale = false;
  if (state.isPending || players.isPending) {
    body = <LoadingState />;
  } else if (!state.data || !players.data) {
    body = (
      <ListError
        message={friendlyLoadError(failed.find((q) => q.error)?.error, LOAD_GAME_ERROR)}
        onRetry={retry}
      />
    );
  } else if (state.data.status !== 'in_progress' || !state.data.batter) {
    body = (
      <View style={styles.message}>
        <ThemedText type="subtitle" style={styles.centered}>
          Nothing to score
        </ThemedText>
        <ThemedText themeColor="onSurfaceVariant" style={styles.centered}>
          {state.data.status === 'in_progress'
            ? 'There is no batter up right now.'
            : 'This game is not in progress, so no runner event can be recorded.'}
        </ThemedText>
        <PrimaryButton label="Back to game" onPress={goBack} />
      </View>
    );
  } else {
    stale = failed.length > 0;
    body = (
      <RunnersForm
        key={formKey}
        gameId={id}
        state={state.data}
        players={players.data}
        goBack={goBack}
        onStartOver={() => setFormKey((k) => k + 1)}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen options={{ title: 'Runners' }} />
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
export default function RunnersScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <ScoringGuard gameId={id}>
      <RunnersContent />
    </ScoringGuard>
  );
}

function RunnersForm({
  gameId,
  state,
  players,
  goBack,
  onStartOver,
}: {
  gameId: string;
  state: GameState;
  players: ReadonlyMap<string, PlayerInfo>;
  goBack: () => void;
  onStartOver: () => void;
}) {
  const record = useRecordRunnerEvent(gameId);

  const [kind, setKind] = useState<RunnerEventKind | null>(null);
  const [rows, setRows] = useState<Advance[]>(() => runnerRows(state.runners, []));
  // Who made the play (caught stealing, pickoff) or the error (advance on error).
  const [fielders, setFielders] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The game version this sheet began from. It is what the write is checked against, and it never
  // follows the cache: an event built on old runners must not be sent against a newer game.
  const [draftVersion] = useState(state.version);
  const [sendFailed, setSendFailed] = useState(false);
  // Set synchronously so a second press in the same tick cannot start a second request.
  const busy = useRef(false);

  const pending = record.isPending;
  const noRunners = !state.runners.first && !state.runners.second && !state.runners.third;

  const chooseKind = (next: RunnerEventKind) => {
    if (busy.current || pending) return;
    setSendFailed(false);
    setError(null);
    setKind(next);
    setFielders([]);
    setRows(runnerRows(state.runners, suggestRunnerMoves(next, state.runners)));
  };

  const setRow = (index: number, next: Advance) => {
    setSendFailed(false);
    setRows((current) => current.map((row, i) => (i === index ? next : row)));
  };

  const labelFor = (row: Advance): string =>
    `On ${ordinal(row.from_base)}: ${shortPlayerName(players.get(row.runner_id)?.name)}`;

  const moves = movesFromRows(rows);
  const problem = kind ? runnerEventProblem(kind, moves, state.outs, state.runners) : null;
  const putOut = kind === 'caught_stealing' || kind === 'pickoff';
  const onError = kind === 'advance_on_error';
  const sequence = creditsForSequence(fielders, 1);
  const fielding: FieldingCredit[] | null = onError
    ? fielders.length > 0
      ? [errorCredit(fielders[0])]
      : null
    : putOut && sequence.length > 0
      ? sequence
      : null;
  const blocker =
    kind === null
      ? 'Choose what happened.'
      : onError && fielders.length === 0
        ? 'Choose who made the error.'
        : problem;

  const confirm = () => {
    if (busy.current || pending || blocker !== null || kind === null) return;
    busy.current = true;
    setError(null);
    // A new attempt: whatever an earlier failed send left behind no longer speaks for this one.
    setSendFailed(false);
    record.mutate(
      { kind, moves, expectedVersion: draftVersion, fielding },
      {
        onSuccess: goBack,
        // The failed write has refetched the game by now (see useStateMutation): if the version
        // moved, the event may be recorded and the sheet is not sent again.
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
          This game changed while the event was being sent. It may already be recorded.
        </ThemedText>
        <PrimaryButton label="Back to game" onPress={goBack} />
        <SecondaryButton label="Start over" onPress={onStartOver} />
      </View>
    );
  }

  if (noRunners) {
    return (
      <View style={styles.message}>
        <ThemedText type="subtitle" style={styles.centered}>
          No runners on base
        </ThemedText>
        <ThemedText themeColor="onSurfaceVariant" style={styles.centered}>
          There is nobody to move right now.
        </ThemedText>
        <PrimaryButton label="Back to game" onPress={goBack} />
      </View>
    );
  }

  const situation =
    (state.inning !== null && state.half !== null ? `${formatHalfInning(state.inning, state.half)} · ` : '') +
    `${state.outs} ${state.outs === 1 ? 'out' : 'outs'}`;
  // A balk moves every runner up one base, so its rows are shown, not edited.
  const locked = kind === 'balk';

  return (
    <FormScreen>
      <ThemedText type="smallBold" themeColor="onSurfaceVariant">
        {situation}
      </ThemedText>

      <View style={styles.group}>
        <ThemedText type="smallBold">What happened</ThemedText>
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Event">
          {RUNNER_EVENT_KINDS.map((k) => (
            <KindChip
              key={k.value}
              label={k.label}
              selected={kind === k.value}
              disabled={pending}
              onPress={() => chooseKind(k.value)}
            />
          ))}
        </View>
      </View>

      <View style={styles.group}>
        <ThemedText type="smallBold">Runners</ThemedText>
        {kind === null ? (
          <ThemedText type="small" themeColor="onSurfaceVariant">
            Choose what happened and the runners are filled in for you. Change any that moved
            differently.
          </ThemedText>
        ) : (
          rows.map((row, i) =>
            locked ? (
              <ThemedText key={row.runner_id} style={styles.lockedRow}>
                {labelFor(row)} {row.to_base === 4 ? 'scores' : `to ${ordinal(row.to_base ?? row.from_base)}`}
              </ThemedText>
            ) : (
              <RunnerRow key={row.runner_id} label={labelFor(row)} advance={row} onChange={(next) => setRow(i, next)} />
            )
          )
        )}
      </View>

      {onError || putOut ? (
        <FieldingPicker
          title={onError ? 'Error by' : 'Put out by'}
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
      {blocker ? (
        <ThemedText type="small" themeColor="onSurfaceVariant" accessibilityLiveRegion="polite">
          {blocker}
        </ThemedText>
      ) : null}
      <PrimaryButton label="Confirm" onPress={confirm} disabled={blocker !== null} loading={pending} />
      <SecondaryButton label="Cancel" onPress={goBack} disabled={pending} />
    </FormScreen>
  );
}

/** A single choice. The selected one is filled, bold and carries a check mark, not just a colour. */
function KindChip({
  label,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={`Event ${label}`}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? theme.primaryContainer : theme.surfaceContainer,
          borderColor: selected ? theme.primaryContainer : theme.surfaceContainerHighest,
        },
        (pressed || disabled) && styles.dim,
      ]}>
      <ThemedText
        style={{ color: selected ? theme.onPrimaryFill : theme.onSurface, fontWeight: selected ? '800' : '500' }}>
        {selected ? `✓ ${label}` : label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  staleRow: { paddingHorizontal: Spacing.md, paddingTop: Spacing.sm },
  message: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  centered: { textAlign: 'center' },
  group: { gap: Spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chip: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.sm,
    borderWidth: 1,
    paddingHorizontal: Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockedRow: { minHeight: MIN_TOUCH, textAlignVertical: 'center' },
  dim: { opacity: 0.5 },
});
