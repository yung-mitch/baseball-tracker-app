import { Stack, useRouter, type Href } from 'expo-router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { EmptyState, HeaderButton, ListError, LoadingState, MIN_TOUCH } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { STATUS_LABELS, useGames, type GameListItem } from '@/lib/games-api';
import { usePermissions } from '@/lib/permissions';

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
  // Only league staff may create games; everyone else just sees the list.
  const { canManageLeague } = usePermissions();

  const startGame = () => router.push('/new-game/teams');

  let body;
  if (isPending) {
    body = <LoadingState />;
  } else if (isError) {
    body = <ListError message={error.message} onRetry={() => void refetch()} />;
  } else if (data.length === 0) {
    body = canManageLeague ? (
      <EmptyState
        title="Start your first game"
        body="Pick two teams and score every pitch."
        actionLabel="New game"
        onAction={startGame}
      />
    ) : (
      <EmptyState
        title="No games yet"
        body="Games show up here once league staff set them up."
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.awayName} at ${item.homeName}, ${STATUS_LABELS[item.status] ?? item.status}, ${formatDate(item)}`}
            onPress={() => router.push(`/game/${item.id}` as Href)}
            style={({ pressed }) => [
              styles.row,
              { backgroundColor: theme.backgroundElement },
              pressed && styles.pressed,
            ]}>
            <View style={styles.matchup}>
              <TeamBadge team={item.awayTeam} />
              <ThemedText type="default" style={styles.teams} numberOfLines={1}>
                {item.awayName} at {item.homeName}
              </ThemedText>
              <TeamBadge team={item.homeTeam} />
            </View>
            <ThemedText
              type="small"
              style={item.status === 'in_progress' ? { color: theme.success } : undefined}
              themeColor={item.status === 'in_progress' ? undefined : 'textSecondary'}>
              {STATUS_LABELS[item.status] ?? item.status} · {formatDate(item)}
            </ThemedText>
          </Pressable>
        )}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen
        options={{
          headerRight: canManageLeague
            ? () => <HeaderButton label="+" accessibilityLabel="New game" onPress={startGame} />
            : () => null,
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
  pressed: { opacity: 0.6 },
  matchup: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  teams: { fontWeight: '600', flexShrink: 1 },
});
