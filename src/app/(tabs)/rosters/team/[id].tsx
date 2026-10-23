import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { FlatList, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { EmptyState, ListError, LoadingState, MIN_TOUCH, PrimaryButton } from '@/components/ui';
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

  // League staff and the team's manager edit the roster; everyone else reads it.
  const canAddPlayers = usePermissions().canManageRoster(id);

  const teamName = teams.data?.find((t) => t.id === id)?.name ?? 'Team';
  const addPlayer = () =>
    router.push({ pathname: '/rosters/new-player', params: { teamId: id } });

  let body;
  if (isPending) {
    body = <LoadingState />;
  } else if (isError) {
    body = <ListError message={error.message} onRetry={() => void refetch()} />;
  } else if (data.length === 0) {
    body = canAddPlayers ? (
      <EmptyState
        title="Add your first player"
        body={`Build the ${teamName} roster one player at a time.`}
        actionLabel="Add player"
        onAction={addPlayer}
      />
    ) : (
      <EmptyState title="No players yet" body={`The ${teamName} roster is empty.`} />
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
});
