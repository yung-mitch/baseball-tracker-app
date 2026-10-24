import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { FlatList, StyleSheet, View } from 'react-native';

import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  EmptyState,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
} from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { usePermissions } from '@/lib/permissions';
import { usePlayers, useTeams, type RosterPlayer } from '@/lib/roster-api';

function describe(player: RosterPlayer): string {
  const number = player.jerseyNumber ? `#${player.jerseyNumber} ` : '';
  const position = player.primaryPosition ? ` · ${player.primaryPosition}` : '';
  return `${number}${player.firstName} ${player.lastName}${position}`;
}

export default function TeamScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const theme = useTheme();
  const teams = useTeams();
  const { data, isPending, isError, error, refetch, isRefetching } = usePlayers(id);

  // League staff and the team's manager edit the roster and the team; everyone else reads them.
  // A team admin is read-only here (private.is_team_manager).
  const permissions = usePermissions();
  const canAddPlayers = permissions.canManageRoster(id);
  const canEditTeam = permissions.canManageTeam(id);

  // Only a team of the active league is shown: a link to another league's team, or a screen
  // left open across a league switch, reads as not found rather than as an empty roster.
  const team = teams.data?.find((t) => t.id === id);
  const teamName = team?.name ?? 'Team';
  const addPlayer = () =>
    router.push({ pathname: '/rosters/new-player', params: { teamId: id } });
  const openStaff = () => router.push({ pathname: '/rosters/team/[id]/staff', params: { id } });

  // The team's badge and name, with Edit and Edit staff for its manager and league staff. Every
  // member can open the coaching staff list.
  const header = team ? (
    <View style={[styles.header, { backgroundColor: theme.backgroundElement }]}>
      <View style={styles.identity}>
        <TeamBadge team={team} size="md" />
        <View style={styles.flex}>
          <ThemedText type="subtitle" numberOfLines={2}>
            {team.name}
          </ThemedText>
          {team.shortName ? (
            <ThemedText type="small" themeColor="textSecondary">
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
    </View>
  ) : null;

  let body;
  if (teams.isPending || isPending) {
    body = <LoadingState />;
  } else if (!teams.data) {
    body = (
      <ListError
        message={teams.error?.message ?? 'Could not load the teams.'}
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
        <ListError message={error.message} onRetry={() => void refetch()} />
      </View>
    );
  } else if (data.length === 0) {
    body = (
      <View style={styles.flex}>
        <View style={styles.list}>{header}</View>
        {canAddPlayers ? (
          <EmptyState
            title="Add your first player"
            body={`Build the ${teamName} roster one player at a time.`}
            actionLabel="Add player"
            onAction={addPlayer}
          />
        ) : (
          <EmptyState title="No players yet" body={`The ${teamName} roster is empty.`} />
        )}
      </View>
    );
  } else {
    body = (
      <FlatList
        data={data}
        keyExtractor={(player) => player.entryId}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        onRefresh={() => void refetch()}
        refreshing={isRefetching}
        ListHeaderComponent={header}
        ListFooterComponent={
          canAddPlayers ? (
            <View style={styles.footer}>
              <PrimaryButton label="Add player" onPress={addPlayer} />
            </View>
          ) : null
        }
        renderItem={({ item }) => (
          <View
            accessible
            accessibilityLabel={describe(item)}
            style={[styles.row, { backgroundColor: theme.backgroundElement }]}>
            <ThemedText>{describe(item)}</ThemedText>
          </View>
        )}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen options={{ title: teamName }} />
      {body}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.three,
    gap: Spacing.two,
  },
  row: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    justifyContent: 'center',
  },
  footer: { paddingTop: Spacing.two },
  header: { borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.three, marginBottom: Spacing.two },
  identity: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
