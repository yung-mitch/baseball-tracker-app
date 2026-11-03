import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Card, SectionTitle } from '@/components/league/settings-ui';
import { ViewOnlyBadge } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ChipGroup,
  EmptyState,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { usePermissions } from '@/lib/permissions';
import {
  BATS,
  canEditPlayer,
  historyBySeason,
  historyEntryLabel,
  playerFactsLabel,
  rosterErrorMessage,
  THROWS,
  validatePlayerInput,
  type Bats,
  type PlayerInputErrors,
  type Throws,
} from '@/lib/roster';
import { usePlayer, useUpdatePlayer, type PlayerDetails } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';

/** Edits a player's names, birthdate, bats and throws (`useUpdatePlayer`). */
function PlayerEditor({ player, onDone }: { player: PlayerDetails; onDone: () => void }) {
  const update = useUpdatePlayer();
  const [firstName, setFirstName] = useState(player.firstName);
  const [lastName, setLastName] = useState(player.lastName);
  const [birthdate, setBirthdate] = useState(player.birthdate ?? '');
  const [bats, setBats] = useState<Bats | null>(player.bats);
  const [throws, setThrows] = useState<Throws | null>(player.throws);
  const [errors, setErrors] = useState<PlayerInputErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  async function save() {
    const input = { firstName, lastName, birthdate, bats, throws };
    const checked = validatePlayerInput(input);
    setErrors(checked.errors ?? {});
    setSaveError(null);
    if (checked.errors) return;
    try {
      await update.mutateAsync({ playerId: player.id, ...input });
      onDone();
    } catch (e) {
      setSaveError(rosterErrorMessage(e, 'Could not save the player.'));
    }
  }

  return (
    <Card>
      <TextField
        label="First name"
        value={firstName}
        onChangeText={setFirstName}
        error={errors.firstName}
        autoCapitalize="words"
      />
      <TextField
        label="Last name"
        value={lastName}
        onChangeText={setLastName}
        error={errors.lastName}
        autoCapitalize="words"
      />
      <TextField
        label="Birthdate (optional)"
        value={birthdate}
        onChangeText={setBirthdate}
        error={errors.birthdate}
        placeholder="YYYY-MM-DD"
        autoCorrect={false}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
      />
      <ChipGroup label="Bats" options={BATS} value={bats} onChange={setBats} />
      <ChipGroup label="Throws" options={THROWS} value={throws} onChange={setThrows} />
      {saveError ? <ErrorText>{saveError}</ErrorText> : null}
      <View style={styles.row}>
        <PrimaryButton label="Save" loading={update.isPending} onPress={() => void save()} />
        <SecondaryButton label="Cancel" disabled={update.isPending} onPress={onDone} />
      </View>
    </Card>
  );
}

/**
 * A player's details and roster history by season. Every member reads it; league staff, and the
 * manager of a team the player is active on this season, edit the details (`canEditPlayer`, the
 * mirror of `private.can_edit_player`). Roster entries are edited from the team screen. League
 * staff also get "Transfer" on each season where the player is active and which is not archived
 * (`transfer_player` refuses archived seasons and non-staff).
 */
export default function PlayerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const player = usePlayer(id);
  const currentSeason = useCurrentSeason();
  const permissions = usePermissions();
  const [editing, setEditing] = useState(false);

  if (player.isPending) return <LoadingState />;
  if (player.isError) {
    return (
      <ListError
        message={rosterErrorMessage(player.error, 'Could not load the player.')}
        onRetry={() => void player.refetch()}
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
  const canEdit = canEditPlayer(
    permissions,
    data.history,
    currentSeason.data?.id ?? null
  );
  const facts = playerFactsLabel(data);
  const seasons = historyBySeason(data.history);

  return (
    <FormScreen>
      <Stack.Screen options={{ title: `${data.firstName} ${data.lastName}` }} />
      {canEdit ? null : <ViewOnlyBadge />}
      {editing ? (
        <PlayerEditor player={data} onDone={() => setEditing(false)} />
      ) : (
        <Card>
          <ThemedText type="subtitle">
            {data.firstName} {data.lastName}
          </ThemedText>
          {facts ? <ThemedText themeColor="onSurfaceVariant">{facts}</ThemedText> : null}
          {canEdit ? <SecondaryButton label="Edit player" onPress={() => setEditing(true)} /> : null}
          <SecondaryButton
            label="View stats"
            onPress={() => router.push(`/stats/player/${data.id}` as Href)}
          />
        </Card>
      )}
      <SectionTitle>Roster history</SectionTitle>
      {seasons.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">Not on any roster yet.</ThemedText>
      ) : (
        seasons.map((season) => (
          <Card key={season.seasonId}>
            <ThemedText type="smallBold">
              {season.seasonName}
              {season.isCurrent ? ' · Current' : season.archived ? ' · Archived' : ''}
            </ThemedText>
            {season.entries.map((entry) => (
              <ThemedText key={entry.entryId} themeColor={entry.active ? 'onSurface' : 'onSurfaceVariant'}>
                {historyEntryLabel(entry)}
              </ThemedText>
            ))}
            {permissions.canManageLeague && !season.archived && season.entries.some((e) => e.active) ? (
              <SecondaryButton
                label="Transfer"
                accessibilityLabel={`Transfer ${data.firstName} ${data.lastName} for ${season.seasonName}`}
                onPress={() =>
                  router.push({
                    pathname: '/rosters/transfer',
                    params: { playerId: data.id, seasonId: season.seasonId },
                  })
                }
              />
            ) : null}
          </Card>
        ))
      )}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
