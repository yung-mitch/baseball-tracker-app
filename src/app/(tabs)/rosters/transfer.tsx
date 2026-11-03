import { Stack, useLocalSearchParams, type Href } from 'expo-router';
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
  joinNames,
  transferConfirmation,
  transferErrorMessage,
  transferTargets,
  validateRosterEntry,
  type PlayerHistoryEntry,
  type Position,
  type RosterEntryErrors,
} from '@/lib/roster';
import { usePlayer, useTeams, useTransferPlayer, type Team } from '@/lib/roster-api';
import { useGoBackOr } from '@/lib/nav';

/**
 * The modal's Cancel button, on every state of the screen (a modal has no other way out on web).
 * It is disabled while a transfer is going: leaving then would pop the sheet twice when the
 * transfer succeeds (the sheet's own `goBack()` and the Cancel's).
 */
function CancelHeader({ disabled = false }: { disabled?: boolean }) {
  const goBack = useGoBackOr('/rosters');
  return (
    <Stack.Screen
      options={{
        headerLeft: () => <HeaderButton label="Cancel" disabled={disabled} onPress={() => goBack()} />,
      }}
    />
  );
}

/** What the confirmation question and the targets are computed from. */
type TransferContext = {
  playerName: string;
  /** The player's active entries in the season: the teams they leave. */
  leaving: PlayerHistoryEntry[];
  /** `leaving[0]`, for the season's name. */
  season: PlayerHistoryEntry;
  targets: Team[];
};

/**
 * Moves a player to another team for one season (`useTransferPlayer`). The season is the one the
 * player's page was showing, passed in the route, so it can be a past (not archived) season too.
 */
function TransferForm({ playerId, seasonId }: { playerId: string; seasonId: string }) {
  const goBack = useGoBackOr(`/rosters/player/${playerId}` as Href);
  const player = usePlayer(playerId);
  const teams = useTeams();
  const transfer = useTransferPlayer();
  const [toTeamId, setToTeamId] = useState<string | null>(null);
  const [jerseyNumber, setJerseyNumber] = useState('');
  const [position, setPosition] = useState<Position | null>(null);
  const [errors, setErrors] = useState<RosterEntryErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  // The context the player confirmed. Once they press Transfer it is kept as it was: the refetch
  // after a successful transfer makes the new team the player's team, and the open sheet must not
  // redraw against that before it closes. A failure clears it.
  const [confirmed, setConfirmed] = useState<TransferContext | null>(null);
  const inFlight = useRef(false);

  let context = confirmed;
  if (!context) {
    if (player.isPending || teams.isPending) {
      return (
        <>
          <CancelHeader />
          <LoadingState />
        </>
      );
    }
    if (player.isError) {
      return (
        <>
          <CancelHeader />
          <ListError
            message={rosterErrorMessage(player.error, 'Could not load the player.')}
            onRetry={() => void player.refetch()}
          />
        </>
      );
    }
    if (teams.isError) {
      return (
        <>
          <CancelHeader />
          <ListError
            message={rosterErrorMessage(teams.error, 'Could not load the teams.')}
            onRetry={() => void teams.refetch()}
          />
        </>
      );
    }
    if (!player.data) {
      return (
        <>
          <CancelHeader />
          <EmptyState
            title="Player not found"
            body="This player is not in the league you are working in. They may belong to another league, or were removed."
          />
        </>
      );
    }

    const data = player.data;
    const playerName = `${data.firstName} ${data.lastName}`;
    // What there is to transfer: the player's active entries in this season.
    const leaving = data.history.filter((e) => e.seasonId === seasonId && e.active);
    if (leaving.length === 0) {
      return (
        <>
          <CancelHeader />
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
          <CancelHeader />
          <EmptyState
            title="Season archived"
            body={`${season.seasonName} is archived, so players can't be transferred in it. A league admin must unarchive it first.`}
          />
        </>
      );
    }
    context = {
      playerName,
      leaving,
      season,
      targets: transferTargets(
        teams.data,
        leaving.map((e) => e.teamId)
      ),
    };
  }

  const { playerName, leaving, season, targets } = context;
  const target = targets.find((t) => t.id === toTeamId) ?? null;

  async function submit(toTeam: string) {
    if (inFlight.current) return;
    const checked = validateRosterEntry({ jerseyNumber, primaryPosition: position });
    setErrors(checked.errors ?? {});
    setSaveError(null);
    if (checked.errors) return;
    inFlight.current = true;
    setConfirmed(context);
    try {
      await transfer.mutateAsync({
        playerId,
        toTeamId: toTeam,
        seasonId,
        ...(checked.values.jersey_number ? { jerseyNumber: checked.values.jersey_number } : {}),
        ...(checked.values.primary_position ? { primaryPosition: checked.values.primary_position } : {}),
      });
      goBack();
    } catch (e) {
      setConfirmed(null);
      setSaveError(transferErrorMessage(e, 'Could not transfer the player.'));
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <FormScreen>
      <CancelHeader disabled={confirmed !== null} />
      <ThemedText type="subtitle">{playerName}</ThemedText>
      <ThemedText themeColor="onSurfaceVariant">
        {joinNames(leaving.map((e) => e.teamName))} · {season.seasonName}
      </ThemedText>
      {targets.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">There is no other team to move them to.</ThemedText>
      ) : (
        <>
          <ChipGroup
            label="Move to"
            options={targets.map((t) => t.id)}
            value={toTeamId}
            onChange={setToTeamId}
            formatLabel={(id) => targets.find((t) => t.id === id)?.name ?? id}
          />
          <ThemedText type="small" themeColor="onSurfaceVariant">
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
      <>
        <CancelHeader />
        <NoAccess
          title="You can't transfer players"
          body="Only league staff can transfer players between teams."
        />
      </>
    );
  }
  if (!playerId || !seasonId) {
    return (
      <>
        <CancelHeader />
        <EmptyState title="Nothing to transfer" body="Open a player and choose Transfer." />
      </>
    );
  }
  return <TransferForm playerId={playerId} seasonId={seasonId} />;
}
