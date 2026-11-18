import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { FilterSheet } from '@/components/FilterSheet';
import { ViewOnlyBadge } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ChipGroup, EmptyState, ListError, LoadingState, MIN_TOUCH, SwitchField } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { friendlyLoadError } from '@/lib/friendly-error';
import { usePermissions } from '@/lib/permissions';
import { pitcherBoard } from '@/lib/pitcher-board';
import { useTeams, type Team } from '@/lib/roster-api';
import { localDateTitle } from '@/lib/schedule';
import { useCurrentSeason } from '@/lib/season';
import {
  usePitcherEligibility,
  usePitcherWatchlist,
  useToggleWatch,
  type PitcherEligibilityRow,
} from '@/lib/stats-api';

export const PITCHERS_ERROR = "Couldn't load pitcher availability.";

function PitcherRow({
  row,
  team,
  onOpen,
  watched,
  onToggleWatch,
}: {
  row: PitcherEligibilityRow;
  team: Team | undefined;
  onOpen: () => void;
  watched: boolean;
  onToggleWatch: () => void;
}) {
  const theme = useTheme();
  const last =
    row.lastPitchedOn === null
      ? 'Never pitched'
      : `Last threw ${row.lastPitches ?? 0} pitches on ${localDateTitle(row.lastPitchedOn)}`;
  const status = row.availableToday
    ? 'Available'
    : row.eligibleOn
      ? `Back ${localDateTitle(row.eligibleOn)}`
      : 'Resting';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.name}, ${team?.name ?? 'Unknown team'}, ${status}. ${last}`}
      onPress={onOpen}
      style={({ pressed }) => [styles.row, { backgroundColor: theme.surfaceContainer }, pressed && styles.pressed]}>
      <View style={styles.top}>
        {team ? <TeamBadge team={team} /> : null}
        <ThemedText numberOfLines={1} style={styles.flexShrink}>
          {row.name}
        </ThemedText>
        <ThemedText type="smallBold" style={styles.status}>
          {status}
        </ThemedText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            watched ? `Remove ${row.name} from your watchlist` : `Add ${row.name} to your watchlist`
          }
          accessibilityState={{ selected: watched }}
          hitSlop={8}
          onPress={onToggleWatch}
          style={({ pressed }) => [styles.star, pressed && styles.pressed]}>
          <MaterialIcons
            name={watched ? 'star' : 'star-border'}
            size={24}
            color={watched ? theme.secondary : theme.onSurfaceVariant}
            aria-hidden
          />
        </Pressable>
      </View>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        {last}
      </ThemedText>
    </Pressable>
  );
}

/**
 * Who can pitch today: players grouped "Available today" and "Resting", from the league's pitch
 * rest rules (`v_pitcher_eligibility`). Everyone reads it. It lists every active rostered player
 * (D-142); the filters narrow it to a team and to the member's starred players (their watchlist),
 * and starred players come first.
 */
export default function PitchersScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ teamId?: string }>();
  const { isViewerOnly } = usePermissions();
  const currentSeason = useCurrentSeason();
  const teams = useTeams();
  const [picked, setPicked] = useState<string | null>(params.teamId ?? null);
  const teamList = teams.data ?? [];
  // A team from another league (or a stale link) is not in this league's list: ignore it.
  const teamId = teamList.some((t) => t.id === picked) ? picked : null;
  const seasonId = currentSeason.data?.id ?? null;
  const eligibility = usePitcherEligibility(currentSeason.isSuccess ? seasonId : null, teamId);
  const teamMap = new Map(teamList.map((t) => [t.id, t]));
  const watchlist = usePitcherWatchlist();
  const toggleWatch = useToggleWatch();
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const watched = watchlist.data ?? new Set<string>();

  const refresh = usePullRefresh(() => [teams.refetch, ...(currentSeason.isSuccess && seasonId ? [eligibility.refetch] : [])]);
  const failed = [currentSeason, teams, eligibility].find((q) => q.isError);
  let body;
  if (currentSeason.isPending || teams.isPending) {
    body = <LoadingState />;
  } else if (failed) {
    body = (
      <ListError
        message={friendlyLoadError(failed.error, PITCHERS_ERROR)}
        onRetry={() => {
          void currentSeason.refetch();
          void teams.refetch();
          void eligibility.refetch();
        }}
      />
    );
  } else if (seasonId === null) {
    body = <EmptyState title="No current season" body="Availability shows once an owner sets up a season." />;
  } else if (!eligibility.data) {
    body = <LoadingState />;
  } else {
    const board = pitcherBoard(eligibility.data, { teamId, watched, watchlistOnly });
    const open = (id: string) => router.push(`/stats/player/${id}` as Href);
    body =
      board.available.length === 0 && board.resting.length === 0 ? (
        watchlistOnly ? (
          <EmptyState
            title="Your watchlist is empty"
            body="Tap the star next to a player to add them. Turn off Watchlist only to see everyone."
          />
        ) : (
          <EmptyState title="No players yet" body="Players show up here once they are on a team's roster." />
        )
      ) : (
        <>
          <View style={styles.section}>
            <ThemedText type="subtitle" accessibilityRole="header">
              Available today
            </ThemedText>
            {board.available.length === 0 ? (
              <ThemedText themeColor="onSurfaceVariant">Nobody is available.</ThemedText>
            ) : (
              board.available.map((r) => (
                <PitcherRow key={`${r.teamId}-${r.playerId}`} row={r} team={teamMap.get(r.teamId)} onOpen={() => open(r.playerId)}
                  watched={watched.has(r.playerId)}
                  onToggleWatch={() => toggleWatch.mutate({ playerId: r.playerId, watch: !watched.has(r.playerId) })}
                />
              ))
            )}
          </View>
          <View style={styles.section}>
            <ThemedText type="subtitle" accessibilityRole="header">
              Resting
            </ThemedText>
            {board.resting.length === 0 ? (
              <ThemedText themeColor="onSurfaceVariant">Nobody is resting.</ThemedText>
            ) : (
              board.resting.map((r) => (
                <PitcherRow key={`${r.teamId}-${r.playerId}`} row={r} team={teamMap.get(r.teamId)} onOpen={() => open(r.playerId)}
                  watched={watched.has(r.playerId)}
                  onToggleWatch={() => toggleWatch.mutate({ playerId: r.playerId, watch: !watched.has(r.playerId) })}
                />
              ))
            )}
          </View>
        </>
      );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen options={{ headerRight: isViewerOnly ? () => <ViewOnlyBadge /> : () => null }} />
      <ScrollView
        testID="stats-scroll"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.page}
        refreshControl={<RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} />}>
        <FilterSheet activeCount={(teamId ? 1 : 0) + (watchlistOnly ? 1 : 0)}>
          {teamList.length > 1 ? (
            <ChipGroup
              label="Team"
              options={teamList.map((t) => t.id)}
              value={teamId}
              onChange={setPicked}
              formatLabel={(id) => teamMap.get(id)?.name ?? id}
            />
          ) : null}
          <SwitchField
            label="Watchlist only"
            value={watchlistOnly}
            onValueChange={setWatchlistOnly}
            hint="Your starred players. Only you see your watchlist."
          />
        </FilterSheet>
        {toggleWatch.isError ? (
          <ThemedText type="small" themeColor="error" accessibilityRole="alert">
            Couldn&apos;t update your watchlist. Try again.
          </ThemedText>
        ) : null}
        {body}
      </ScrollView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  page: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: Spacing.md,
  },
  section: { gap: Spacing.sm },
  row: { minHeight: MIN_TOUCH, borderRadius: Spacing.sm, padding: Spacing.sm, gap: Spacing.xxs },
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  status: { marginLeft: 'auto' },
  star: { width: MIN_TOUCH - 8, height: MIN_TOUCH - 8, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
});
