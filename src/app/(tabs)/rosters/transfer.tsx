import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ChipGroup,
  EmptyState,
  ErrorText,
  FormScreen,
  HeaderButton,
  ListError,
  LoadingState,
  PrimaryButton,
  TextField,
} from '@/components/ui';
import { usePermissions } from '@/lib/permissions';
import {
  MAX_JERSEY_DIGITS,
  POSITIONS,
  rosterErrorMessage,
  transferConfirmation,
  transferErrorMessage,
  transferTargets,
  validateRosterEntry,
  type Position,
  type RosterEntryErrors,
} from '@/lib/roster';
import { usePlayer, useTeams, useTransferPlayer } from '@/lib/roster-api';

/**
 * Moves a player to another team for one season (`useTransferPlayer`). The season is the one the
 * player's page was showing, passed in the route, so it can be a past (not archived) season too.
 */
function TransferForm({ playerId, seasonId }: { playerId: string; seasonId: string }) {
  const router = useRouter();
  const player = usePlayer(playerId);
  const teams = useTeams();
  const transfer = useTransferPlayer();
  const [toTeamId, setToTeamId] = useState<string | null>(null);
  const [jerseyNumber, setJerseyNumber] = useState('');
  const [position, setPosition] = useState<Position | null>(null);
  const [errors, setErrors] = useState<RosterEntryErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const header = (
    <Stack.Screen
      options={{ headerLeft: () => <HeaderButton label="Cancel" onPress={() => router.back()} /> }}
    />
  );

  if (player.isPending || teams.isPending) return <LoadingState />;
  if (player.isError) {
    return (
      <ListError
        message={rosterErrorMessage(player.error, 'Could not load the player.')}
        onRetry={() => void player.refetch()}
      />
    );
  }
  if (teams.isError) {
    return (
      <ListError
        message={rosterErrorMessage(teams.error, 'Could not load the teams.')}
        onRetry={() => void teams.refetch()}
      />
    );
  }
  if (!player.data) {
    return (
      <EmptyState
        title="Player not found"
        body="This player is not in the league you are working in. They may belong to another league, or were removed."
      />
    );
  }

  const data = player.data;
  const playerName = `${data.firstName} ${data.lastName}`;
  // What there is to transfer: the player's active entries in this season.
  const leaving = data.history.filter((e) => e.seasonId === seasonId && e.active);
  if (leaving.length === 0) {
    return (
      <>
        {header}
        <EmptyState
          title="Nothing to transfer"
          body={`${playerName} is not on an active roster in this season. To put them on a team, use "Add existing player" on the team's roster.`}
        />
      </>
    );
  }
  const season = leaving[0];
  if (season.archived) {
    return (
      <>
        {header}
        <EmptyState
          title="Season archived"
          body={`${season.seasonName} is archived, so players can't be transferred in it. A league admin must unarchive it first.`}
        />
      </>
    );
  }

  const targets = transferTargets(
    teams.data,
    leaving.map((e) => e.teamId)
  );
  const target = targets.find((t) => t.id === toTeamId) ?? null;

  async function submit(toTeam: string) {
    if (inFlight.current) return;
    const checked = validateRosterEntry({ jerseyNumber, primaryPosition: position });
    setErrors(checked.errors ?? {});
    setSaveError(null);
    if (checked.errors) return;
    inFlight.current = true;
    try {
      await transfer.mutateAsync({
        playerId,
        toTeamId: toTeam,
        seasonId,
        ...(checked.values.jersey_number ? { jerseyNumber: checked.values.jersey_number } : {}),
        ...(checked.values.primary_position ? { primaryPosition: checked.values.primary_position } : {}),
      });
      router.back();
    } catch (e) {
      setSaveError(transferErrorMessage(e, 'Could not transfer the player.'));
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <FormScreen>
      {header}
      <ThemedText type="subtitle">{playerName}</ThemedText>
      <ThemedText themeColor="textSecondary">
        {leaving.map((e) => e.teamName).join(' and ')} · {season.seasonName}
      </ThemedText>
      {targets.length === 0 ? (
        <ThemedText themeColor="textSecondary">There is no other team to move them to.</ThemedText>
      ) : (
        <>
          <ChipGroup
            label="Move to"
            options={targets.map((t) => t.id)}
            value={toTeamId}
            onChange={setToTeamId}
            formatLabel={(id) => targets.find((t) => t.id === id)?.name ?? id}
          />
          <ThemedText type="small" themeColor="textSecondary">
            Leave the jersey and position blank to keep the ones they have now.
          </ThemedText>
          <TextField
            label="Jersey number (optional)"
            value={jerseyNumber}
            onChangeText={setJerseyNumber}
            error={errors.jerseyNumber}
            placeholder={leaving[0].jerseyNumber ?? ''}
            keyboardType="number-pad"
            maxLength={MAX_JERSEY_DIGITS}
            editable={!transfer.isPending}
          />
          <ChipGroup label="Position" options={POSITIONS} value={position} onChange={setPosition} />
          {target ? (
            <ThemedText>
              {transferConfirmation({
                playerName,
                fromTeams: leaving.map((e) => e.teamName),
                toTeam: target.name,
                seasonName: season.seasonName,
              })}
            </ThemedText>
          ) : null}
          {saveError ? <ErrorText>{saveError}</ErrorText> : null}
          <PrimaryButton
            label="Transfer"
            disabled={!target}
            loading={transfer.isPending}
            onPress={() => target && void submit(target.id)}
          />
        </>
      )}
    </FormScreen>
  );
}

/** Transferring a player is for league staff (`transfer_player` refuses anyone else); others get a notice. */
export default function TransferScreen() {
  const { playerId, seasonId } = useLocalSearchParams<{ playerId: string; seasonId: string }>();
  const { canManageLeague } = usePermissions();
  if (!canManageLeague) {
    return (
      <NoAccess
        title="You can't transfer players"
        body="Only league staff can transfer players between teams."
      />
    );
  }
  if (!playerId || !seasonId) {
    return <EmptyState title="Nothing to transfer" body="Open a player and choose Transfer." />;
  }
  return <TransferForm playerId={playerId} seasonId={seasonId} />;
}
