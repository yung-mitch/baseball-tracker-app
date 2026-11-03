import { useRouter, type Href } from 'expo-router';
import type { UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';

import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ListError, MIN_TOUCH, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { searchLeague, type SearchResult } from '@/lib/player-search';
import type { Team } from '@/lib/roster-api';
import type { LeaguePlayer } from '@/lib/stats-api';

export const SEARCH_LABEL = 'Search players and teams';
export const SEARCH_ERROR = "Couldn't load the players.";
export const SEARCH_MIN_LENGTH = 2;

/** Results show once the query has this many characters (matches `searchLeague`). */
export const isSearching = (query: string) => query.trim().length >= SEARCH_MIN_LENGTH;

export function SearchField({ value, onChangeText }: { value: string; onChangeText: (text: string) => void }) {
  return (
    <TextField
      label={SEARCH_LABEL}
      value={value}
      onChangeText={onChangeText}
      placeholder="Name or team"
      returnKeyType="search"
      onSubmitEditing={() => Keyboard.dismiss()}
      autoCapitalize="none"
      autoCorrect={false}
      clearButtonMode="while-editing"
    />
  );
}

/** Players and teams matching `query`. Local and cheap, so it runs on every keystroke. */
export function SearchResults({
  query,
  teams,
  players,
}: {
  query: string;
  teams: readonly Team[];
  /** The screen owns the query (`useSearchPlayers`), so its pull-to-refresh can refetch it. */
  players: UseQueryResult<LeaguePlayer[]>;
}) {
  const router = useRouter();
  const theme = useTheme();
  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const results = useMemo(
    () => (players.data ? searchLeague(query, players.data, teams) : []),
    [query, players.data, teams]
  );

  if (players.isError) {
    return <ListError message={friendlyLoadError(players.error, SEARCH_ERROR)} onRetry={() => void players.refetch()} />;
  }
  if (!players.data) {
    return <ThemedText themeColor="onSurfaceVariant">Loading players…</ThemedText>;
  }
  if (results.length === 0) {
    return <ThemedText themeColor="onSurfaceVariant">No players or teams match</ThemedText>;
  }

  return (
    <View style={styles.list}>
      {results.map((r: SearchResult) => {
        if (r.kind === 'team') {
          const team = teamMap.get(r.team.id) ?? r.team;
          return (
            <Pressable
              key={`team-${r.team.id}`}
              accessibilityRole="button"
              accessibilityLabel={`Team ${r.team.name}`}
              onPress={() => router.push(`/stats/team/${r.team.id}` as Href)}
              style={({ pressed }) => [styles.row, { backgroundColor: theme.surfaceContainer }, pressed && styles.pressed]}>
              <TeamBadge team={team} />
              <ThemedText numberOfLines={1} style={styles.shrink}>
                {r.team.name}
              </ThemedText>
              <ThemedText type="small" themeColor="onSurfaceVariant">
                Team
              </ThemedText>
            </Pressable>
          );
        }
        const { player } = r;
        const team = player.teamId ? teamMap.get(player.teamId) : undefined;
        const teamName = team?.name ?? 'No team this season';
        const parts = [player.name, teamName];
        if (player.jersey) parts.push(`number ${player.jersey}`);
        if (player.position) parts.push(player.position);
        if (!player.active) parts.push('inactive');
        return (
          <Pressable
            key={`player-${player.id}`}
            accessibilityRole="button"
            accessibilityLabel={parts.join(', ')}
            onPress={() => router.push(`/stats/player/${player.id}` as Href)}
            style={({ pressed }) => [styles.row, { backgroundColor: theme.surfaceContainer }, pressed && styles.pressed]}>
            {team ? <TeamBadge team={team} /> : null}
            <View style={styles.shrink}>
              <ThemedText numberOfLines={1}>{player.name}</ThemedText>
              <ThemedText type="small" themeColor="onSurfaceVariant" numberOfLines={1}>
                {[teamName, player.jersey ? `#${player.jersey}` : null, player.position].filter(Boolean).join(' · ')}
              </ThemedText>
            </View>
            {!player.active ? (
              <ThemedText type="small" themeColor="onSurfaceVariant">
                Inactive
              </ThemedText>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.xs },
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderRadius: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
  },
  shrink: { flexShrink: 1, flexGrow: 1 },
  pressed: { opacity: 0.6 },
});
