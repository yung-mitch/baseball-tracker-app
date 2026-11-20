import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';

import { NameOnlyBadge } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  ChipGroup,
  EmptyState,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
  SwitchField,
  TextField,
} from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useDefaultLineup } from '@/lib/default-lineup-api';
import { useLightRoster } from '@/lib/game-api';
import { MIN_LINEUP_SLOTS, SMALL_ROSTER_MESSAGE } from '@/lib/lineup';
import { lineupCandidates } from '@/lib/lineup-candidates';
import { pickName } from '@/lib/light-roster';
import { usePermissions } from '@/lib/permissions';
import {
  canEditRosterEntry,
  MAX_JERSEY_DIGITS,
  POSITIONS,
  rosterErrorMessage,
  validateRosterEntry,
  type Position,
  type RosterEntryErrors,
  type RosterEntryRights,
} from '@/lib/roster';
import { useTeamRoster, useTeams, useUpdateRosterEntry, type RosterEntry } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { seasonChipText } from '@/lib/seasons';
import { useSeasons } from '@/lib/seasons-api';

function describe(player: RosterEntry): string {
  const number = player.jerseyNumber ? `#${player.jerseyNumber} ` : '';
  const position = player.primaryPosition ? ` · ${player.primaryPosition}` : '';
  const inactive = player.active ? '' : ' · Inactive';
  return `${number}${player.firstName} ${player.lastName}${position}${inactive}`;
}

const asPosition = (value: string | null): Position | null =>
  value !== null && (POSITIONS as readonly string[]).includes(value) ? (value as Position) : null;

/** Active entries first; each group keeps the roster's jersey order. */
const activeFirst = (entries: RosterEntry[]) => [
  ...entries.filter((e) => e.active),
  ...entries.filter((e) => !e.active),
];

/**
 * Edits one roster entry: jersey, position and active. Who may do what is `canEditRosterEntry`;
 * the database checks again (`roster_entries_update`, `roster_entries_no_poach`).
 */
function RosterEntrySheet({
  entry,
  rights,
  onClose,
  onOpenPlayer,
}: {
  entry: RosterEntry;
  rights: RosterEntryRights;
  onClose: () => void;
  onOpenPlayer: () => void;
}) {
  const update = useUpdateRosterEntry();
  const [jerseyNumber, setJerseyNumber] = useState(entry.jerseyNumber ?? '');
  const [position, setPosition] = useState<Position | null>(asPosition(entry.primaryPosition));
  const [active, setActive] = useState(entry.active);
  const [errors, setErrors] = useState<RosterEntryErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  // An inactive entry can be turned back on only when the player isn't active elsewhere
  // (managers); turning it off is always allowed.
  const activeLocked = !entry.active && !rights.activate;

  async function save() {
    const checked = validateRosterEntry({ jerseyNumber, primaryPosition: position });
    setErrors(checked.errors ?? {});
    setSaveError(null);
    if (checked.errors) return;
    try {
      await update.mutateAsync({ entryId: entry.entryId, jerseyNumber, primaryPosition: position, active });
      onClose();
    } catch (e) {
      setSaveError(rosterErrorMessage(e, 'Could not save the roster entry.'));
    }
  }

  return (
    <FormScreen>
      <ThemedText type="subtitle">
        {entry.firstName} {entry.lastName}
      </ThemedText>
      <TextField
        label="Jersey number"
        value={jerseyNumber}
        onChangeText={setJerseyNumber}
        error={errors.jerseyNumber}
        keyboardType="number-pad"
        maxLength={MAX_JERSEY_DIGITS}
        editable={!update.isPending}
      />
      <ChipGroup label="Position" options={POSITIONS} value={position} onChange={setPosition} />
      <SwitchField
        label="Active"
        value={active}
        onValueChange={setActive}
        disabled={activeLocked || update.isPending}
        hint="Inactive players stay on the roster but are left out of lineups."
      />
      {saveError ? <ErrorText>{saveError}</ErrorText> : null}
      <View style={styles.actions}>
        <PrimaryButton label="Save" loading={update.isPending} onPress={() => void save()} />
        <SecondaryButton label="Cancel" disabled={update.isPending} onPress={onClose} />
        <SecondaryButton label="Player details" disabled={update.isPending} onPress={onOpenPlayer} />
      </View>
    </FormScreen>
  );
}

export default function TeamScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const theme = useTheme();
  const teams = useTeams();
  const currentSeason = useCurrentSeason();
  const seasons = useSeasons();

  // League staff and the team's manager edit the roster and the team; everyone else reads them.
  // A team admin is read-only here (private.is_team_manager).
  const permissions = usePermissions();
  // A name-only team has no roster to manage (D-90): only its named players, read-only.
  const team = teams.data?.find((t) => t.id === id);
  const nameOnly = team?.kind === 'name_only';
  const light = useLightRoster(nameOnly ? id : null);
  const canAddPlayers = !nameOnly && permissions.canManageRoster(id);
  const canEditTeam = permissions.canManageTeam(id);
  // A rostered team's default lineup, for owners and scorers (D-112); everyone else does not see it.
  const showDefaultLineup = team !== undefined && !nameOnly && permissions.canEditDefaultLineup;
  const defaultLineup = useDefaultLineup(showDefaultLineup ? id : null);
  const isStaff = permissions.canManageLeague;
  // An owner can give a name-only team a full roster (D-155).
  const canConvert = nameOnly && permissions.isOwner;

  // Staff may look at any season; everyone else sees the current one. Null: the current season.
  const [pickedSeasonId, setPickedSeasonId] = useState<string | null>(null);
  const seasonId = isStaff ? (pickedSeasonId ?? undefined) : undefined;
  const { data, isPending, isError, error, refetch, isRefetching } = useTeamRoster(id, seasonId);
  const currentSeasonId = currentSeason.data?.id ?? null;
  // The default lineup needs nine available players in the current season (D-117); a saved one stays editable.
  const enoughForDefault = lineupCandidates(data, currentSeasonId).length >= MIN_LINEUP_SLOTS;
  const shownSeasonId = seasonId ?? currentSeasonId;
  // Both add flows write into the current season.
  const canAddHere = canAddPlayers && shownSeasonId !== null && shownSeasonId === currentSeasonId;

  const [editing, setEditing] = useState<RosterEntry | null>(null);
  const rightsOf = (entry: RosterEntry) => canEditRosterEntry(permissions);

  // Only a team of the active league is shown: a link to another league's team, or a screen
  // left open across a league switch, reads as not found rather than as an empty roster.
  const teamName = team?.name ?? 'Team';
  const addPlayer = () =>
    router.push({ pathname: '/rosters/new-player', params: { teamId: id } });
  const addExisting = () =>
    router.push({ pathname: '/rosters/add-to-roster', params: { teamId: id } });
  const openStaff = () => router.push({ pathname: '/rosters/team/[id]/staff', params: { id } });
  const openPlayer = (playerId: string) =>
    router.push({ pathname: '/rosters/player/[id]', params: { id: playerId } });

  const seasonLabel = currentSeason.data ? currentSeason.data.name : currentSeason.isSuccess ? 'No current season' : null;

  // The team's badge and name, with Edit and Edit staff for its manager and league staff. Every
  // member can open the coaching staff list. Staff get the season picker; others the current season.
  const seasonList = seasons.data ?? [];
  const showPicker = isStaff && seasonList.length > 0;
  const headerCard = team ? (
    <View style={[styles.header, { backgroundColor: theme.surfaceContainer }]}>
      <View style={styles.identity}>
        <TeamBadge team={team} size="md" />
        <View style={styles.flex}>
          <ThemedText type="subtitle" numberOfLines={2}>
            {team.name}
          </ThemedText>
          {nameOnly ? <NameOnlyBadge /> : null}
          {team.shortName ? (
            <ThemedText type="small" themeColor="onSurfaceVariant">
              {team.shortName}
            </ThemedText>
          ) : null}
        </View>
      </View>
      <View style={styles.actions}>
        {canEditTeam ? (
          <>
            <SecondaryButton
              label="Edit"
              onPress={() => router.push({ pathname: '/rosters/team/[id]/edit', params: { id } })}
            />
            <SecondaryButton label="Edit staff" onPress={openStaff} />
          </>
        ) : (
          <SecondaryButton label="Coaching staff" onPress={openStaff} />
        )}
      </View>
      {canConvert ? (
        <View style={styles.defaultLineup}>
          <ThemedText type="small" themeColor="onSurfaceVariant">
            Want to track this team&apos;s players, lineups and pitch counts?
          </ThemedText>
          <SecondaryButton
            label="Convert to full roster"
            onPress={() => router.push(`/rosters/team/${id}/convert` as Href)}
          />
        </View>
      ) : null}
      {showDefaultLineup ? (
        <View style={styles.defaultLineup}>
          <ThemedText type="smallBold">Default lineup</ThemedText>
          {enoughForDefault || defaultLineup.data ? (
            <>
              <ThemedText type="small" themeColor="onSurfaceVariant">
                {defaultLineup.data
                  ? 'Set. Use it in one tap when you build a game lineup.'
                  : 'Not set. Save a usual batting order to reuse it in games.'}
              </ThemedText>
              <SecondaryButton
                label={defaultLineup.data ? 'Edit default lineup' : 'Set default lineup'}
                onPress={() => router.push(`/rosters/team/${id}/default-lineup` as Href)}
              />
            </>
          ) : (
            <ThemedText type="small" themeColor="onSurfaceVariant">
              {SMALL_ROSTER_MESSAGE}
            </ThemedText>
          )}
        </View>
      ) : null}
      {showPicker ? null : seasonLabel ? (
        <ThemedText type="small" themeColor="onSurfaceVariant">
          {seasonLabel}
        </ThemedText>
      ) : null}
    </View>
  ) : null;
  // Staff pick any live season, archived ones included; the roster below follows the pick.
  const header = team ? (
    <>
      {headerCard}
      {showPicker ? (
        <ChipGroup
          label="Season"
          options={seasonList.map((s) => s.id)}
          value={shownSeasonId}
          onChange={(next) => next && setPickedSeasonId(next)}
          allowClear={false}
          formatLabel={(seasonId) => {
            const season = seasonList.find((s) => s.id === seasonId);
            return season ? seasonChipText(season) : seasonId;
          }}
        />
      ) : null}
    </>
  ) : null;

  const addButtons = canAddHere ? (
    <View style={styles.footer}>
      <PrimaryButton label="Add player" onPress={addPlayer} />
      <SecondaryButton label="Add existing player" onPress={addExisting} />
    </View>
  ) : null;

  let body;
  if (nameOnly && !teams.isPending) {
    body = (
      <FlatList
        data={light.data ?? []}
        keyExtractor={(player) => player.playerId}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        onRefresh={() => void light.refetch()}
        refreshing={light.isRefetching}
        ListHeaderComponent={header}
        ListEmptyComponent={
          light.isPending ? (
            <LoadingState />
          ) : light.isError ? (
            <ListError
              message={rosterErrorMessage(light.error, 'Could not load the players.')}
              onRetry={() => void light.refetch()}
            />
          ) : (
            <EmptyState
              title="No players named yet"
              body={`Players show up here once a scorer names them in a ${teamName} lineup.`}
            />
          )
        }
        renderItem={({ item }) => (
          <View style={[styles.row, { backgroundColor: theme.surfaceContainer }]}>
            <ThemedText>{pickName(item)}</ThemedText>
          </View>
        )}
      />
    );
  } else if (teams.isPending || isPending) {
    body = <LoadingState />;
  } else if (!teams.data) {
    body = (
      <ListError
        message={rosterErrorMessage(teams.error, 'Could not load the teams.')}
        onRetry={() => void teams.refetch()}
      />
    );
  } else if (!team) {
    body = (
      <EmptyState
        title="Team not found"
        body="This team is not in the league you are working in. It may belong to another league, or it was removed."
      />
    );
  } else if (isError) {
    // The team itself loaded, so its header (and Edit, Edit staff or Coaching staff) stays.
    body = (
      <View style={styles.flex}>
        <View style={styles.list}>{header}</View>
        <ListError message={rosterErrorMessage(error, 'Could not load the roster.')} onRetry={() => void refetch()} />
      </View>
    );
  } else if (data.length === 0) {
    body = (
      <View style={styles.flex}>
        <View style={styles.list}>{header}</View>
        {canAddHere ? (
          <>
            <EmptyState
              title="Add your first player"
              body={`Build the ${teamName} roster one player at a time.`}
              actionLabel="Add player"
              onAction={addPlayer}
            />
            <View style={styles.list}>
              <SecondaryButton label="Add existing player" onPress={addExisting} />
            </View>
          </>
        ) : (
          <EmptyState title="No players yet" body={`The ${teamName} roster is empty.`} />
        )}
      </View>
    );
  } else {
    body = (
      <FlatList
        data={activeFirst(data)}
        keyExtractor={(player) => player.entryId}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        onRefresh={() => void refetch()}
        refreshing={isRefetching}
        ListHeaderComponent={
          <>
            {header}
            {addButtons}
          </>
        }
        renderItem={({ item }) => {
          const canEdit = rightsOf(item).edit;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={canEdit ? `Edit ${describe(item)}` : describe(item)}
              onPress={() => (canEdit ? setEditing(item) : openPlayer(item.playerId))}
              style={({ pressed }) => [
                styles.row,
                { backgroundColor: theme.surfaceContainer },
                pressed && styles.pressed,
              ]}>
              <ThemedText themeColor={item.active ? 'onSurface' : 'onSurfaceVariant'}>{describe(item)}</ThemedText>
            </Pressable>
          );
        }}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen options={{ title: teamName }} />
      {body}
      <Modal
        visible={editing !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setEditing(null)}>
        {editing ? (
          <RosterEntrySheet
            key={editing.entryId}
            entry={editing}
            rights={rightsOf(editing)}
            onClose={() => setEditing(null)}
            onOpenPlayer={() => {
              setEditing(null);
              openPlayer(editing.playerId);
            }}
          />
        ) : null}
      </Modal>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  row: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
  footer: { paddingBottom: Spacing.sm, gap: Spacing.sm },
  header: { borderRadius: Spacing.sm, padding: Spacing.md, gap: Spacing.md, marginBottom: Spacing.sm },
  identity: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  defaultLineup: { gap: Spacing.xs, alignItems: 'flex-start' },
});
