import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ScoringGuard } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  ChipGroup,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import {
  useCurrentPitcher,
  useGameRoster,
  useGameState,
  useGameTeams,
  useLineup,
  useLineupSlots,
  useSubstitute,
} from '@/lib/game-api';
import { lineupCandidates } from '@/lib/lineup-candidates';
import { isStaleStateError, LOAD_GAME_ERROR, scoringErrorText } from '@/lib/scoring-errors';
import { POSITIONS, usePlayers, type RosterPlayer } from '@/lib/roster-api';
import {
  canSubmitSubstitution,
  defaultPosition,
  incomingCandidates,
  positionRequired,
  reEntryOptions,
  SUB_TYPES,
  type SubType,
} from '@/lib/substitution';

const LOAD_PITCHER_ERROR = "Couldn't load the current pitcher. Check your connection and try again.";
const LOAD_LINEUP_ERROR = "Couldn't load the lineup. Check your connection and try again.";
const LOAD_STARTERS_ERROR = "Couldn't load the starting lineups. Check your connection and try again.";

/** One selectable row: a player or other single choice, at least 44pt tall. */
function ChoiceRow({
  label,
  detail,
  selected,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  detail?: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        { backgroundColor: selected ? theme.accent : theme.backgroundElement },
        pressed && styles.dim,
      ]}>
      <ThemedText style={[styles.choiceName, selected && styles.selectedText]} numberOfLines={1}>
        {label}
      </ThemedText>
      {detail ? (
        <ThemedText type="small" style={selected ? styles.selectedText : undefined} themeColor={selected ? undefined : 'textSecondary'}>
          {detail}
        </ThemedText>
      ) : null}
    </Pressable>
  );
}

function jerseyText(jersey: string | null | undefined): string {
  return jersey ? ` #${jersey}` : '';
}

/** The players who may come in, already filtered for the substitution type. */
function IncomingPicker({
  roster,
  candidates,
  pitchingChange,
  value,
  onChange,
}: {
  roster: ReturnType<typeof usePlayers>;
  candidates: readonly RosterPlayer[];
  pitchingChange: boolean;
  value: string | null;
  onChange: (playerId: string) => void;
}) {
  if (roster.isPending) return <LoadingState />;
  if (roster.isError) {
    return <ListError message="Could not load the roster." onRetry={() => void roster.refetch()} />;
  }
  if (candidates.length === 0) {
    return (
      <ThemedText themeColor="textSecondary">
        {pitchingChange
          ? 'Nobody else is on this roster. Add a player in the Rosters tab first.'
          : 'Everyone on this roster is already in the lineup. Add a player in the Rosters tab first.'}
      </ThemedText>
    );
  }
  return (
    <View style={styles.list} accessibilityRole="radiogroup">
      {candidates.map((player) => {
        const name = `${player.firstName} ${player.lastName}`;
        return (
          <ChoiceRow
            key={player.playerId}
            label={`${name}${jerseyText(player.jerseyNumber)}`}
            detail={player.primaryPosition ?? undefined}
            selected={value === player.playerId}
            accessibilityLabel={`Player coming in ${name}`}
            onPress={() => onChange(player.playerId)}
          />
        );
      })}
    </View>
  );
}

function SubstitutionsContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const teams = useGameTeams(id);
  const roster = useGameRoster(id);
  const state = useGameState(id);

  let body;
  if (teams.isPending || roster.isPending || state.isPending) {
    body = <LoadingState />;
  } else if (teams.isError || roster.isError || state.isError || !teams.data || !roster.data || !state.data) {
    const failed = [teams, roster, state].filter((q) => q.isError);
    body = (
      <ListError
        message={friendlyLoadError(failed.find((q) => q.error)?.error, LOAD_GAME_ERROR)}
        onRetry={() => failed.forEach((q) => void q.refetch())}
      />
    );
  } else {
    body = <SubstitutionForm gameId={id} teams={teams.data} roster={roster.data} version={state.data.version} />;
  }
  return <ThemedView style={styles.flex}>{body}</ThemedView>;
}

/** Opened without scoring rights (a deep link), this shows a read-only notice, not the controls. */
export default function SubstitutionsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <ScoringGuard gameId={id}>
      <SubstitutionsContent />
    </ScoringGuard>
  );
}

type Teams = NonNullable<ReturnType<typeof useGameTeams>['data']>;
type Roster = NonNullable<ReturnType<typeof useGameRoster>['data']>;

function SubstitutionForm({
  gameId,
  teams,
  roster,
  version,
}: {
  gameId: string;
  teams: Teams;
  roster: Roster;
  /** The game version on screen when the form opened; sent with the write. */
  version: number;
}) {
  // The version the write is checked against. It is fixed when the form opens, so a change to the
  // game after that cannot slip through a stale form. The one exception is a refused stale write
  // (40001): nothing was written and the failed write refetched the game, so the form takes the
  // version the screen now shows, and the scorer, who was told to look, can send again.
  const [openedAt, setOpenedAt] = useState(version);
  const [takeLatest, setTakeLatest] = useState(false);
  if (takeLatest && version !== openedAt) {
    setOpenedAt(version);
    setTakeLatest(false);
  }
  const substitution = useSubstitute(gameId);
  const [teamId, setTeamId] = useState<string | null>(null);

  const teamOptions = [`${teams.awayName} (away)`, `${teams.homeName} (home)`] as const;
  const teamByLabel: Record<string, string> = {
    [teamOptions[0]]: teams.awayTeamId,
    [teamOptions[1]]: teams.homeTeamId,
  };
  const selectedTeamLabel = teamId === null ? null : teamOptions[teamId === teams.awayTeamId ? 0 : 1];

  const chooseTeam = (label: string | null) => {
    if (label === null) return;
    setTeamId(teamByLabel[label]);
    substitution.reset();
  };

  return (
    <FormScreen>
      <ChipGroup
        label="Team"
        options={teamOptions}
        value={selectedTeamLabel}
        allowClear={false}
        onChange={chooseTeam}
      />
      {/* Keyed by team, so changing team starts the picks over. */}
      {teamId ? (
        <TeamSubstitution
          key={teamId}
          gameId={gameId}
          teamId={teamId}
          seasonId={teams.seasonId}
          roster={roster}
          substitution={substitution}
          expectedVersion={openedAt}
          onStale={() => setTakeLatest(true)}
        />
      ) : null}
    </FormScreen>
  );
}

function TeamSubstitution({
  gameId,
  teamId,
  seasonId,
  roster,
  substitution,
  expectedVersion,
  onStale,
}: {
  gameId: string;
  teamId: string;
  /** The game's season: who may come in is the team's roster in that season. */
  seasonId: string;
  roster: Roster;
  substitution: ReturnType<typeof useSubstitute>;
  expectedVersion: number;
  /** A write was refused as stale: the form should take the version the screen now shows. */
  onStale: () => void;
}) {
  const router = useRouter();
  const submitting = useRef(false);

  const [playerOut, setPlayerOut] = useState<string | null>(null);
  const [playerIn, setPlayerIn] = useState<string | null>(null);
  const [subType, setSubType] = useState<SubType | null>(null);
  const [position, setPosition] = useState<string | null>(null);
  // Re-entry has one pick: the starter coming back (he goes in for the player in his slot).
  const [reEntryPick, setReEntryPick] = useState<string | null>(null);

  const pitchingChange = subType === 'pitching_change';
  const reEntry = subType === 're_entry';
  const lineup = useLineup(gameId, teamId);
  const startingLineups = useLineupSlots(gameId);
  const lineupIds = new Set((lineup.data ?? []).map((entry) => entry.player_id));
  const reEntryChoices = reEntryOptions(
    startingLineups.data?.[teamId] ?? [],
    lineup.data ?? [],
    roster.reEntered ?? new Set<string>()
  );
  const reEntryChoice = reEntryChoices.find((option) => option.playerIn === reEntryPick) ?? null;
  // A pitching change always takes out the team's current pitcher, who need not be in the
  // batting order (pinch-hit for, or a DH bats for him), so he is read from the open
  // pitching appearance instead of being picked from the lineup.
  const pitcher = useCurrentPitcher(gameId, teamId, pitchingChange);
  const currentPitcherId = pitcher.data ?? null;
  const outgoing = pitchingChange
    ? currentPitcherId
    : reEntry
      ? (reEntryChoice?.playerOut ?? null)
      : playerOut;

  // The team's active roster in the game's own season (never the current season by default),
  // less anyone who plays for the other team in this game (a player transferred mid-game).
  const teamRoster = usePlayers(teamId, seasonId);
  const eligible = lineupCandidates(teamRoster.data, seasonId).filter(
    (p) => (roster.teamOf.get(p.playerId) ?? teamId) === teamId
  );
  const candidates = incomingCandidates(eligible, subType, lineupIds, outgoing);
  // A pick the current type no longer offers (a lineup player chosen to pitch, then the type
  // changed) does not count.
  const incoming = reEntry
    ? (reEntryChoice?.playerIn ?? null)
    : candidates.some((p) => p.playerId === playerIn) ? playerIn : null;

  const typeLabels = SUB_TYPES.map((t) => t.label);
  const selectedTypeLabel = SUB_TYPES.find((t) => t.value === subType)?.label ?? null;

  const canSubmit = canSubmitSubstitution({
    teamId,
    playerOut: outgoing,
    playerIn: incoming,
    subType,
    position,
    currentPitcherId,
  });

  const chooseOut = (playerId: string) => {
    setPlayerOut(playerId);
    setPosition(defaultPosition(subType, roster.positionOf.get(playerId) ?? null));
    substitution.reset();
  };

  const chooseReEntry = (option: { playerIn: string; playerOut: string }) => {
    setReEntryPick(option.playerIn);
    setPosition(defaultPosition('re_entry', roster.positionOf.get(option.playerOut) ?? null));
    substitution.reset();
  };

  const chooseType = (label: string | null) => {
    const next = SUB_TYPES.find((t) => t.label === label)?.value ?? null;
    if (next === null) return;
    setSubType(next);
    setReEntryPick(null);
    // Re-entry waits for its pick, which sets the position.
    setPosition(
      next === 're_entry'
        ? null
        : defaultPosition(next, playerOut ? (roster.positionOf.get(playerOut) ?? null) : null)
    );
    substitution.reset();
  };

  const onSubmit = () => {
    if (submitting.current || !canSubmit || !outgoing || !incoming || !subType) return;
    submitting.current = true;
    substitution.mutate(
      {
        sub: { teamId, playerOut: outgoing, playerIn: incoming, subType, newPosition: position },
        expectedVersion,
      },
      {
        onSuccess: () => {
          if (router.canGoBack()) router.back();
          else router.replace(`/game/${gameId}` as Href);
        },
        onError: (error: Error) => {
          if (isStaleStateError(error)) onStale();
        },
        onSettled: () => {
          submitting.current = false;
        },
      }
    );
  };

  let outgoingPicker;
  if (pitchingChange) {
    if (pitcher.isPending) {
      outgoingPicker = <LoadingState />;
    } else if (pitcher.isError) {
      outgoingPicker = (
        <ListError message={LOAD_PITCHER_ERROR} onRetry={() => void pitcher.refetch()} />
      );
    } else if (currentPitcherId === null) {
      outgoingPicker = (
        <ThemedText themeColor="textSecondary">Nobody is pitching for this team right now.</ThemedText>
      );
    } else {
      const info = roster.players.get(currentPitcherId);
      const name = info?.name ?? 'Unknown player';
      outgoingPicker = (
        <View style={styles.list} accessibilityRole="radiogroup">
          <ChoiceRow
            label={`${name}${jerseyText(info?.jersey)}`}
            detail="Pitching"
            selected
            accessibilityLabel={`Player going out ${name}, the current pitcher`}
            onPress={() => {}}
          />
        </View>
      );
    }
  } else if (lineup.isPending) {
    outgoingPicker = <LoadingState />;
  } else if (lineup.isError) {
    outgoingPicker = <ListError message={LOAD_LINEUP_ERROR} onRetry={() => void lineup.refetch()} />;
  } else {
    outgoingPicker = (
      <View style={styles.list} accessibilityRole="radiogroup">
        {lineup.data.map((entry) => {
          const info = roster.players.get(entry.player_id);
          const name = info?.name ?? 'Unknown player';
          return (
            <ChoiceRow
              key={entry.player_id}
              label={`${entry.batting_order}. ${name}${jerseyText(info?.jersey)}`}
              detail={roster.positionOf.get(entry.player_id)}
              selected={playerOut === entry.player_id}
              accessibilityLabel={`Player going out ${name}, batting ${entry.batting_order}`}
              onPress={() => chooseOut(entry.player_id)}
            />
          );
        })}
      </View>
    );
  }

  // A re-entry is one pick: a starter who left comes back into his own slot, for whoever holds it.
  let reEntryPicker;
  if (lineup.isPending || startingLineups.isPending) {
    reEntryPicker = <LoadingState />;
  } else if (lineup.isError) {
    reEntryPicker = <ListError message={LOAD_LINEUP_ERROR} onRetry={() => void lineup.refetch()} />;
  } else if (startingLineups.isError) {
    reEntryPicker = (
      <ListError message={LOAD_STARTERS_ERROR} onRetry={() => void startingLineups.refetch()} />
    );
  } else if (reEntryChoices.length === 0) {
    reEntryPicker = (
      <ThemedText themeColor="textSecondary">
        No starter can re-enter right now. A starter who left the game can come back once, in his
        own batting spot.
      </ThemedText>
    );
  } else {
    reEntryPicker = (
      <View style={styles.list} accessibilityRole="radiogroup">
        {reEntryChoices.map((option) => {
          const back = roster.players.get(option.playerIn);
          const replaced = roster.players.get(option.playerOut);
          const backName = back?.name ?? 'Unknown player';
          const replacedName = replaced?.name ?? 'Unknown player';
          return (
            <ChoiceRow
              key={option.playerIn}
              label={`${option.battingOrder}. ${backName}${jerseyText(back?.jersey)}`}
              detail={`for ${replacedName}`}
              selected={reEntryPick === option.playerIn}
              accessibilityLabel={`Starter coming back ${backName}, for ${replacedName}, batting ${option.battingOrder}`}
              onPress={() => chooseReEntry(option)}
            />
          );
        })}
      </View>
    );
  }

  return (
    <>
      {/* The type comes first: it decides who can go out and who can come in. */}
      <ChipGroup
        label="Type"
        options={typeLabels}
        value={selectedTypeLabel}
        allowClear={false}
        onChange={chooseType}
      />

      {reEntry ? (
        <View style={styles.group}>
          <ThemedText type="smallBold">Starter coming back</ThemedText>
          {reEntryPicker}
        </View>
      ) : (
        <>
          <View style={styles.group}>
            <ThemedText type="smallBold">Player going out</ThemedText>
            {outgoingPicker}
          </View>

          <View style={styles.group}>
            <ThemedText type="smallBold">Player coming in</ThemedText>
            {pitchingChange || lineup.data ? (
              <IncomingPicker
                roster={teamRoster}
                candidates={candidates}
                pitchingChange={pitchingChange}
                value={incoming}
                onChange={setPlayerIn}
              />
            ) : null}
          </View>
        </>
      )}

      <ChipGroup
        label={
          subType !== null && !positionRequired(subType) ? 'New position (optional)' : 'New position'
        }
        options={POSITIONS}
        value={position as (typeof POSITIONS)[number] | null}
        onChange={setPosition}
      />

      {substitution.isError ? <ErrorText>{scoringErrorText(substitution.error)}</ErrorText> : null}
      <PrimaryButton
        label="Make substitution"
        disabled={!canSubmit}
        loading={substitution.isPending}
        onPress={onSubmit}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  group: { gap: Spacing.two },
  list: { gap: Spacing.one },
  choice: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  choiceName: { flex: 1 },
  selectedText: { color: '#ffffff' },
  dim: { opacity: 0.6 },
});
