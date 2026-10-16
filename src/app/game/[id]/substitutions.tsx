import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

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
import { useGameRoster, useGameTeams, useLineup, useSubstitute } from '@/lib/game-api';
import { POSITIONS, usePlayers } from '@/lib/roster-api';
import {
  availableSubstitutes,
  canSubmitSubstitution,
  defaultPosition,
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

/** Bench players: the team's active roster, minus anyone already in the lineup. */
function IncomingPicker({
  teamId,
  lineupIds,
  value,
  onChange,
}: {
  teamId: string;
  lineupIds: ReadonlySet<string>;
  value: string | null;
  onChange: (playerId: string) => void;
}) {
  const roster = usePlayers(teamId);

  if (roster.isPending) return <LoadingState />;
  if (roster.isError) {
    return <ListError message="Could not load the roster." onRetry={() => void roster.refetch()} />;
  }
  const bench = availableSubstitutes(roster.data, lineupIds);
  if (bench.length === 0) {
    return (
      <ThemedText themeColor="textSecondary">
        Everyone on this roster is already in the lineup. Add a player in the Rosters tab first.
      </ThemedText>
    );
  }
  return (
    <View style={styles.list} accessibilityRole="radiogroup">
      {bench.map((player) => {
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

export default function SubstitutionsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const teams = useGameTeams(id);
  const roster = useGameRoster(id);

  let body;
  if (teams.isPending || roster.isPending) {
    body = <LoadingState />;
  } else if (teams.isError || roster.isError || !teams.data || !roster.data) {
    const failed = [teams, roster].filter((q) => q.isError);
    body = (
      <ListError
        message={failed.find((q) => q.error)?.error?.message ?? 'Could not load the game.'}
        onRetry={() => failed.forEach((q) => void q.refetch())}
      />
    );
  } else {
    body = <SubstitutionForm gameId={id} teams={teams.data} roster={roster.data} />;
  }
  return <ThemedView style={styles.flex}>{body}</ThemedView>;
}

function SubstitutionForm({
  gameId,
  teams,
  roster,
}: {
  gameId: string;
  teams: NonNullable<ReturnType<typeof useGameTeams>['data']>;
  roster: NonNullable<ReturnType<typeof useGameRoster>['data']>;
}) {
  const router = useRouter();
  const substitution = useSubstitute(gameId);
  const submitting = useRef(false);

  const [teamId, setTeamId] = useState<string | null>(null);
  const [playerOut, setPlayerOut] = useState<string | null>(null);
  const [playerIn, setPlayerIn] = useState<string | null>(null);
  const [subType, setSubType] = useState<SubType | null>(null);
  const [position, setPosition] = useState<string | null>(null);

  const lineup = useLineup(gameId, teamId);
  const lineupIds = new Set((lineup.data ?? []).map((entry) => entry.player_id));

  const teamOptions = [`${teams.awayName} (away)`, `${teams.homeName} (home)`] as const;
  const teamByLabel: Record<string, string> = {
    [teamOptions[0]]: teams.awayTeamId,
    [teamOptions[1]]: teams.homeTeamId,
  };
  const selectedTeamLabel = teamId === null ? null : teamOptions[teamId === teams.awayTeamId ? 0 : 1];

  const typeLabels = SUB_TYPES.map((t) => t.label);
  const selectedTypeLabel = SUB_TYPES.find((t) => t.value === subType)?.label ?? null;

  const picks = { teamId, playerOut, playerIn, subType, position };
  const canSubmit = canSubmitSubstitution(picks);

  const chooseTeam = (label: string | null) => {
    if (label === null) return;
    setTeamId(teamByLabel[label]);
    setPlayerOut(null);
    setPlayerIn(null);
    setPosition(null);
    substitution.reset();
  };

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
    if (submitting.current || !canSubmit || !teamId || !playerOut || !playerIn || !subType) return;
    submitting.current = true;
    substitution.mutate(
      { teamId, playerOut, playerIn, subType, newPosition: position },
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

  return (
    <FormScreen>
      <ChipGroup
        label="Team"
        options={teamOptions}
        value={selectedTeamLabel}
        allowClear={false}
        onChange={chooseTeam}
      />

      {teamId ? (
        <>
          <View style={styles.group}>
            <ThemedText type="smallBold">Player going out</ThemedText>
            {lineup.isPending ? (
              <LoadingState />
            ) : lineup.isError ? (
              <ListError message={lineup.error.message} onRetry={() => void lineup.refetch()} />
            ) : (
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
            )}
          </View>

          <View style={styles.group}>
            <ThemedText type="smallBold">Player coming in</ThemedText>
            {lineup.data ? (
              <IncomingPicker
                teamId={teamId}
                lineupIds={lineupIds}
                value={playerIn}
                onChange={setPlayerIn}
              />
            ) : null}
          </View>

          <ChipGroup
            label="Type"
            options={typeLabels}
            value={selectedTypeLabel}
            allowClear={false}
            onChange={chooseType}
          />
          {subType === 'pitching_change' ? (
            <ThemedText type="small" themeColor="textSecondary">
              For a pitching change, pick the current pitcher as the player going out.
            </ThemedText>
          ) : null}

          <ChipGroup
            label={
              subType !== null && !positionRequired(subType) ? 'New position (optional)' : 'New position'
            }
            options={POSITIONS}
            value={position as (typeof POSITIONS)[number] | null}
            onChange={setPosition}
          />

          {substitution.isError ? <ErrorText>{substitution.error.message}</ErrorText> : null}
          <PrimaryButton
            label="Make substitution"
            disabled={!canSubmit}
            loading={substitution.isPending}
            onPress={onSubmit}
          />
        </>
      ) : null}
    </FormScreen>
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
