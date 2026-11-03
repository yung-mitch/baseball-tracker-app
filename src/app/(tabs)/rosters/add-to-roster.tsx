import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { Card } from '@/components/league/settings-ui';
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
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { usePermissions } from '@/lib/permissions';
import {
  addToRosterCandidates,
  filterPlayers,
  MAX_JERSEY_DIGITS,
  POSITIONS,
  rosterErrorMessage,
  validateRosterEntry,
  type LeaguePlayer,
  type Position,
  type RosterEntryErrors,
} from '@/lib/roster';
import { useAddToRoster, useLeaguePlayers, useTeams } from '@/lib/roster-api';
import { NO_SEASON_MESSAGE, useCurrentSeason } from '@/lib/season';
import { useGoBackOr } from '@/lib/nav';

/** What the picker says under a candidate: where they are active this season, if anywhere. */
function candidateNote(player: LeaguePlayer): string {
  const active = player.currentTeams.filter((t) => t.active).map((t) => t.teamName);
  return active.length > 0 ? `Active on ${active.join(', ')} this season` : 'Not on an active roster this season';
}

function AddToRosterForm({ teamId }: { teamId: string }) {
  const goBack = useGoBackOr(`/rosters/team/${teamId}` as Href);
  const theme = useTheme();
  const { canManageLeague } = usePermissions();
  const teams = useTeams();
  const currentSeason = useCurrentSeason();
  const players = useLeaguePlayers();
  const add = useAddToRoster();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<LeaguePlayer | null>(null);
  const [jerseyNumber, setJerseyNumber] = useState('');
  const [position, setPosition] = useState<Position | null>(null);
  const [errors, setErrors] = useState<RosterEntryErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const header = (
    <Stack.Screen
      options={{ headerLeft: () => <HeaderButton label="Cancel" onPress={() => goBack()} /> }}
    />
  );

  if (teams.isPending || currentSeason.isPending || players.isPending) return <LoadingState />;
  if (!teams.data) {
    return (
      <ListError
        message={rosterErrorMessage(teams.error, 'Could not load the teams.')}
        onRetry={() => void teams.refetch()}
      />
    );
  }
  if (currentSeason.isError) {
    return (
      <ListError
        message={rosterErrorMessage(currentSeason.error, 'Could not load the current season.')}
        onRetry={() => void currentSeason.refetch()}
      />
    );
  }
  if (players.isError) {
    return (
      <ListError
        message={rosterErrorMessage(players.error, 'Could not load the players.')}
        onRetry={() => void players.refetch()}
      />
    );
  }
  const team = teams.data.find((t) => t.id === teamId);
  if (!team) {
    return (
      <EmptyState
        title="Team not found"
        body="This team is not in the league you are working in. It may belong to another league, or it was removed."
      />
    );
  }
  const season = currentSeason.data;
  if (!season) {
    return (
      <>
        {header}
        <EmptyState title="No current season" body={NO_SEASON_MESSAGE} />
      </>
    );
  }

  async function save(player: LeaguePlayer, seasonId: string) {
    if (inFlight.current) return;
    const checked = validateRosterEntry({ jerseyNumber, primaryPosition: position });
    setErrors(checked.errors ?? {});
    setSaveError(null);
    if (checked.errors) return;
    inFlight.current = true;
    try {
      await add.mutateAsync({ playerId: player.id, teamId, seasonId, jerseyNumber, primaryPosition: position });
      goBack();
    } catch (e) {
      setSaveError(rosterErrorMessage(e, 'Could not add the player to the roster.'));
    } finally {
      inFlight.current = false;
    }
  }

  if (selected) {
    return (
      <FormScreen>
        {header}
        <ThemedText type="subtitle">
          {selected.firstName} {selected.lastName}
        </ThemedText>
        <ThemedText themeColor="onSurfaceVariant">
          Joins the {team.name} roster for {season.name}.
        </ThemedText>
        <TextField
          label="Jersey number"
          value={jerseyNumber}
          onChangeText={setJerseyNumber}
          error={errors.jerseyNumber}
          keyboardType="number-pad"
          maxLength={MAX_JERSEY_DIGITS}
          editable={!add.isPending}
        />
        <ChipGroup label="Position" options={POSITIONS} value={position} onChange={setPosition} />
        {saveError ? <ErrorText>{saveError}</ErrorText> : null}
        <PrimaryButton label="Add to roster" loading={add.isPending} onPress={() => void save(selected, season.id)} />
        <SecondaryButton
          label="Choose someone else"
          disabled={add.isPending}
          onPress={() => {
            setSelected(null);
            setSaveError(null);
          }}
        />
      </FormScreen>
    );
  }

  // League staff may roster a player on a second team; a manager only someone not active
  // elsewhere this season (roster_entries_no_poach refuses the rest anyway).
  const candidates = addToRosterCandidates(players.data, teamId, canManageLeague);
  const shown = filterPlayers(candidates, query, false);

  return (
    <FormScreen>
      {header}
      <ThemedText themeColor="onSurfaceVariant">
        Pick a league player to add to the {team.name} roster for {season.name}.
      </ThemedText>
      <TextField
        label="Search players"
        value={query}
        onChangeText={setQuery}
        placeholder="Name"
        autoCapitalize="none"
        autoCorrect={false}
      />
      {candidates.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">
          {players.data.length === 0
            ? 'The league has no players yet. Use Add player to create one.'
            : canManageLeague
              ? `Every league player is already on the ${team.name} roster this season. Use Add player to create a new one.`
              : 'Every league player is already on a team this season. Use Add player to create a new one.'}
        </ThemedText>
      ) : shown.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">No matching players.</ThemedText>
      ) : (
        <Card>
          {shown.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityLabel={`${p.firstName} ${p.lastName}`}
              onPress={() => setSelected(p)}
              style={({ pressed }) => [styles.row, { borderColor: theme.surfaceContainerHighest }, pressed && styles.pressed]}>
              <ThemedText style={styles.name}>
                {p.firstName} {p.lastName}
              </ThemedText>
              <ThemedText type="small" themeColor="onSurfaceVariant">
                {candidateNote(p)}
              </ThemedText>
            </Pressable>
          ))}
        </Card>
      )}
    </FormScreen>
  );
}

/** Rostering an existing player is for league staff and the team's manager; anyone else gets a notice. */
export default function AddToRosterScreen() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const { canManageRoster } = usePermissions();
  if (!canManageRoster(teamId)) {
    return (
      <NoAccess
        title="You can't add players"
        body="Only league staff and the team's manager can add players to this roster."
      />
    );
  }
  return <AddToRosterForm teamId={teamId} />;
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TOUCH,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    gap: Spacing.xs,
  },
  pressed: { opacity: 0.6 },
  name: { fontWeight: '600' },
});
