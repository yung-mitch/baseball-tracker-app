import { Stack, useRouter } from 'expo-router';
import { FlatList, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { EmptyState, HeaderButton, ListError, LoadingState, MIN_TOUCH } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { STATUS_LABELS, useGames, type GameListItem } from '@/lib/games-api';

function formatDate(game: GameListItem): string {
  return new Date(game.scheduledAt ?? game.createdAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function GamesScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { data, isPending, isError, error, refetch, isRefetching } = useGames();

  const startGame = () => router.push('/new-game/teams');

  let body;
  if (isPending) {
    body = <LoadingState />;
  } else if (isError) {
    body = <ListError message={error.message} onRetry={() => void refetch()} />;
  } else if (data.length === 0) {
    body = (
      <EmptyState
        title="Start your first game"
        body="Pick two teams and score every pitch."
        actionLabel="New game"
        onAction={startGame}
      />
    );
  } else {
    body = (
      <FlatList
        data={data}
        keyExtractor={(game) => game.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        onRefresh={() => void refetch()}
        refreshing={isRefetching}
        renderItem={({ item }) => (
          <View
            accessible
            accessibilityLabel={`${item.awayName} at ${item.homeName}, ${STATUS_LABELS[item.status] ?? item.status}, ${formatDate(item)}`}
            style={[styles.row, { backgroundColor: theme.backgroundElement }]}>
            <ThemedText type="default" style={styles.teams}>
              {item.awayName} at {item.homeName}
            </ThemedText>
            <ThemedText
              type="small"
              style={item.status === 'in_progress' ? { color: theme.success } : undefined}
              themeColor={item.status === 'in_progress' ? undefined : 'textSecondary'}>
              {STATUS_LABELS[item.status] ?? item.status} · {formatDate(item)}
            </ThemedText>
          </View>
        )}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <HeaderButton label="+" accessibilityLabel="New game" onPress={startGame} />
          ),
        }}
      />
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
    padding: Spacing.three,
    gap: Spacing.one,
  },
  teams: { fontWeight: '600' },
});
