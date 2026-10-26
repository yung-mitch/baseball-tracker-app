import { useRouter } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { EmptyState, ListError, LoadingState, MIN_TOUCH, SwitchField, TextField } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { currentTeamsLabel, filterPlayers, rosterErrorMessage, UNROSTERED_LABEL } from '@/lib/roster';
import { useLeaguePlayers } from '@/lib/roster-api';

/**
 * The league's player directory: every live player, searchable by name, with their teams this
 * season. Every member reads it; editing happens on the player's page and the team rosters.
 */
export default function PlayersScreen() {
  const router = useRouter();
  const theme = useTheme();
  const players = useLeaguePlayers();
  const [query, setQuery] = useState('');
  const [unrosteredOnly, setUnrosteredOnly] = useState(false);

  if (players.isPending) return <LoadingState />;
  if (players.isError) {
    return (
      <ListError
        message={rosterErrorMessage(players.error, 'Could not load the players.')}
        onRetry={() => void players.refetch()}
      />
    );
  }
  if (players.data.length === 0) {
    return (
      <EmptyState
        title="No players yet"
        body="Players show up here once they are added to a team's roster."
      />
    );
  }

  const shown = filterPlayers(players.data, query, unrosteredOnly);
  const filters = (
    <View style={styles.filters}>
      <TextField
        label="Search players"
        value={query}
        onChangeText={setQuery}
        placeholder="Name"
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      <SwitchField
        label={UNROSTERED_LABEL}
        accessibilityLabel={`Only players ${UNROSTERED_LABEL.toLowerCase()}`}
        value={unrosteredOnly}
        onValueChange={setUnrosteredOnly}
      />
    </View>
  );

  return (
    <ThemedView style={styles.flex}>
      <FlatList
        data={shown}
        keyExtractor={(p) => p.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        onRefresh={() => void players.refetch()}
        refreshing={players.isRefetching}
        ListHeaderComponent={filters}
        ListEmptyComponent={
          <EmptyState title="No matching players" body="Try another name, or turn off the filter." />
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.firstName} ${item.lastName}`}
            onPress={() => router.push({ pathname: '/rosters/player/[id]', params: { id: item.id } })}
            style={({ pressed }) => [
              styles.row,
              { backgroundColor: theme.backgroundElement },
              pressed && styles.pressed,
            ]}>
            <ThemedText style={styles.name}>
              {item.firstName} {item.lastName}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {currentTeamsLabel(item)}
            </ThemedText>
          </Pressable>
        )}
      />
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
  filters: { gap: Spacing.two, marginBottom: Spacing.two },
  row: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    justifyContent: 'center',
    gap: Spacing.one,
  },
  pressed: { opacity: 0.6 },
  name: { fontWeight: '600' },
});
