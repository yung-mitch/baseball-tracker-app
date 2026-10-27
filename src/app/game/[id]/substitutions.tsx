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
import {
  useCurrentPitcher,
  useGameRoster,
  useGameState,
  useGameTeams,
  useLineup,
  useSubstitute,
} from '@/lib/game-api';
import { lineupCandidates } from '@/lib/lineup-candidates';
import { scoringErrorText } from '@/lib/scoring-errors';
import { POSITIONS, usePlayers, type RosterPlayer } from '@/lib/roster-api';
import {
  canSubmitSubstitution,
  defaultPosition,
  incomingCandidates,
  positionRequired,
  SUB_TYPES,
  type SubType,
} from '@/lib/substitution';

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
        message={failed.find((q) => q.error)?.error?.message ?? 'Could not load the game.'}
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
  // Fixed at the first render: later changes to the game must not slip through a stale form.
  const [openedAt] = useState(version);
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
}: {
  gameId: string;
  teamId: string;
  /** The game's season: who may come in is the team's roster in that season. */
  seasonId: string;
  roster: Roster;
  substitution: ReturnType<typeof useSubstitute>;
  expectedVersion: number;
}) {
  const router = useRouter();
  const submitting = useRef(false);

  const [playerOut, setPlayerOut] = useState<string | null>(null);
  const [playerIn, setPlayerIn] = useState<string | null>(null);
  const [subType, setSubType] = useState<SubType | null>(null);
  const [position, setPosition] = useState<string | null>(null);

  const pitchingChange = subType === 'pitching_change';
  const lineup = useLineup(gameId, teamId);
  const lineupIds = new Set((lineup.data ?? []).map((entry) => entry.player_id));
  // A pitching change always takes out the team's current pitcher, who need not be in the
  // batting order (pinch-hit for, or a DH bats for him), so he is read from the open
  // pitching appearance instead of being picked from the lineup.
  const pitcher = useCurrentPitcher(gameId, teamId, pitchingChange);
  const currentPitcherId = pitcher.data ?? null;
  const outgoing = pitchingChange ? currentPitcherId : playerOut;

  // The team's active roster in the game's own season (never the current season by default),
  // less anyone who plays for the other team in this game (a player transferred mid-game).
  const teamRoster = usePlayers(teamId, seasonId);
  const eligible = lineupCandidates(teamRoster.data, seasonId).filter(
    (p) => (roster.teamOf.get(p.playerId) ?? teamId) === teamId
  );
  const candidates = incomingCandidates(eligible, subType, lineupIds, outgoing);
  // A pick the current type no longer offers (a lineup player chosen to pitch, then the type
  // changed) does not count.
  const incoming = candidates.some((p) => p.playerId === playerIn) ? playerIn : null;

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

  const chooseType = (label: string | null) => {
    const next = SUB_TYPES.find((t) => t.label === label)?.value ?? null;
    if (next === null) return;
    setSubType(next);
    setPosition(
      defaultPosition(next, playerOut ? (roster.positionOf.get(playerOut) ?? null) : null)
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
        <ListError message={pitcher.error.message} onRetry={() => void pitcher.refetch()} />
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
    outgoingPicker = <ListError message={lineup.error.message} onRetry={() => void lineup.refetch()} />;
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
