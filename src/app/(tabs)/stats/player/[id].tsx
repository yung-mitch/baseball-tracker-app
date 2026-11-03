import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { ViewOnlyBadge } from '@/components/role-ui';
import { StatTable, type StatRow } from '@/components/stat-table';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ChipGroup, EmptyState, ListError, LoadingState, MIN_TOUCH } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { friendlyLoadError } from '@/lib/friendly-error';
import { usePermissions } from '@/lib/permissions';
import { usePlayer, useTeams } from '@/lib/roster-api';
import { localDateTitle } from '@/lib/schedule';
import { useCurrentSeason } from '@/lib/season';
import { seasonChipText } from '@/lib/seasons';
import { useSeasons } from '@/lib/seasons-api';
import { fmtEra, fmtIp, fmtRate } from '@/lib/stat-format';
import {
  useCareer,
  usePlayerGameLog,
  usePlayerSeasonLines,
  type BatTotals,
  type PitTotals,
} from '@/lib/stats-api';

export const PLAYER_STATS_ERROR = "Couldn't load this player's stats.";
export const NO_GAMES_YET = 'No games yet';

const batCells = (b: BatTotals) => [
  String(b.g), String(b.ab), String(b.h), String(b.hr), String(b.rbi), String(b.sb),
  fmtRate(b.avg), fmtRate(b.obp), fmtRate(b.slg), fmtRate(b.ops),
];
const pitCells = (p: PitTotals) => [
  String(p.g), fmtIp(p.outsRecorded), String(p.h), String(p.er), String(p.bb), String(p.k),
  fmtEra(p.era), fmtEra(p.whip),
];

/** The game log for one season: a row per counted game, opening its box score. */
function GameLog({
  playerId,
  seasonId,
  refetchRef,
}: {
  playerId: string;
  seasonId: string;
  refetchRef: MutableRefObject<(() => unknown) | null>;
}) {
  const router = useRouter();
  const theme = useTheme();
  const teams = useTeams();
  const log = usePlayerGameLog(playerId, seasonId);
  useEffect(() => {
    refetchRef.current = log.refetch;
    return () => {
      refetchRef.current = null;
    };
  }, [log.refetch, refetchRef]);
  const teamMap = new Map((teams.data ?? []).map((t) => [t.id, t]));

  if (log.isError || teams.isError) {
    return (
      <ListError
        message={friendlyLoadError(log.error ?? teams.error, PLAYER_STATS_ERROR)}
        onRetry={() => {
          void log.refetch();
          void teams.refetch();
        }}
      />
    );
  }
  if (log.isPending || !log.data) return <LoadingState />;
  const { batting, pitching } = log.data;
  if (batting.length === 0 && pitching.length === 0) {
    return <ThemedText themeColor="onSurfaceVariant">{NO_GAMES_YET}</ThemedText>;
  }

  const row = (
    kind: 'bat' | 'pit',
    g: { gameId: string; date: string | null; opponentTeamId: string | null; isHome: boolean },
    summary: string
  ) => {
    const opp = g.opponentTeamId ? teamMap.get(g.opponentTeamId) : undefined;
    const oppName = opp?.name ?? 'Unknown team';
    const when = g.date ? localDateTitle(g.date) : 'Undated';
    return (
      <Pressable
        key={`${kind}-${g.gameId}`}
        accessibilityRole="button"
        accessibilityLabel={`${when}, ${g.isHome ? 'vs' : 'at'} ${oppName}, ${summary}`}
        onPress={() => router.push(`/game/${g.gameId}/box-score` as Href)}
        style={({ pressed }) => [styles.logRow, { backgroundColor: theme.surfaceContainer }, pressed && styles.pressed]}>
        <View style={styles.logTop}>
          <ThemedText type="smallBold">{when}</ThemedText>
          <ThemedText type="small" themeColor="onSurfaceVariant">
            {g.isHome ? 'vs' : 'at'}
          </ThemedText>
          {opp ? <TeamBadge team={opp} /> : null}
          <ThemedText type="small" numberOfLines={1} style={styles.flexShrink}>
            {oppName}
          </ThemedText>
        </View>
        <ThemedText type="small">{summary}</ThemedText>
      </Pressable>
    );
  };

  return (
    <View style={styles.section}>
      {batting.length > 0 ? (
        <>
          <ThemedText type="smallBold" themeColor="onSurfaceVariant">
            Batting
          </ThemedText>
          {batting.map((g) => row('bat', g, `H/AB ${g.h}/${g.ab} · HR ${g.hr} · RBI ${g.rbi}`))}
        </>
      ) : null}
      {pitching.length > 0 ? (
        <>
          <ThemedText type="smallBold" themeColor="onSurfaceVariant">
            Pitching
          </ThemedText>
          {pitching.map((g) => row('pit', g, `IP ${fmtIp(g.outsRecorded)} · K ${g.k} · ER ${g.er}`))}
        </>
      ) : null}
    </View>
  );
}

/** One player's season-by-season and career lines, and a game log that opens each box score. */
export default function PlayerStatsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { isViewerOnly } = usePermissions();
  const player = usePlayer(id);
  const lines = usePlayerSeasonLines(id);
  const career = useCareer(id);
  const seasons = useSeasons();
  const currentSeason = useCurrentSeason();
  const [pickedSeasonId, setPickedSeasonId] = useState<string | null>(null);

  // The game log below registers its own refetch here while it is shown.
  const logRefetch = useRef<(() => unknown) | null>(null);
  const refresh = usePullRefresh(() => [
    player.refetch,
    lines.refetch,
    career.refetch,
    ...(logRefetch.current ? [logRefetch.current] : []),
  ]);
  const failed = [player, lines, career, seasons].find((q) => q.isError);
  let body;
  if (player.isPending) {
    body = <LoadingState />;
  } else if (failed) {
    body = (
      <ListError
        message={friendlyLoadError(failed.error, PLAYER_STATS_ERROR)}
        onRetry={() => {
          void player.refetch();
          void lines.refetch();
          void career.refetch();
          void seasons.refetch();
        }}
      />
    );
  } else if (!player.data) {
    return (
      <ThemedView style={styles.flex}>
        <EmptyState title="Player not found" body="This player is not in the league you are working in." />
      </ThemedView>
    );
  } else if (lines.isPending || career.isPending || seasons.isPending || !lines.data || !career.data) {
    body = <LoadingState />;
  } else {
    const seasonList = seasons.data ?? [];
    const seasonName = (sid: string) => seasonList.find((s) => s.id === sid)?.name ?? 'Unknown season';
    const order = (sid: string) => {
      const i = seasonList.findIndex((s) => s.id === sid);
      return i < 0 ? seasonList.length : i;
    };
    const batting = [...lines.data.batting].sort((a, b) => order(a.seasonId) - order(b.seasonId));
    const pitching = [...lines.data.pitching].sort((a, b) => order(a.seasonId) - order(b.seasonId));
    const logSeasonIds = [...new Set([...batting, ...pitching].map((l) => l.seasonId))].sort(
      (a, b) => order(a) - order(b)
    );
    const validPick = logSeasonIds.includes(pickedSeasonId ?? '') ? pickedSeasonId : null;
    const logSeasonId =
      validPick ?? (logSeasonIds.includes(currentSeason.data?.id ?? '') ? currentSeason.data?.id : logSeasonIds[0]) ?? null;

    const batRows: StatRow[] = batting.map((l) => ({ key: l.seasonId, label: seasonName(l.seasonId), cells: batCells(l) }));
    if (career.data.batting) batRows.push({ key: 'career', label: 'Career', cells: batCells(career.data.batting) });
    const pitRows: StatRow[] = pitching.map((l) => ({ key: l.seasonId, label: seasonName(l.seasonId), cells: pitCells(l) }));
    if (career.data.pitching) pitRows.push({ key: 'career', label: 'Career', cells: pitCells(career.data.pitching) });

    body = (
      <>
        <ThemedText type="subtitle" accessibilityRole="header">
          {player.data.firstName} {player.data.lastName}
        </ThemedText>
        {batRows.length === 0 && pitRows.length === 0 ? (
          <EmptyState title="No finished games yet" body="Stats appear once a game this player was in is final." />
        ) : null}
        {batRows.length > 0 ? (
          <View style={styles.section}>
            <ThemedText type="subtitle" accessibilityRole="header">
              Batting
            </ThemedText>
            <StatTable
              title="Batting by season"
              labelWidth={112}
              columns={[
                { label: 'G', width: 32 },
                { label: 'AB', width: 40 },
                { label: 'H', width: 36 },
                { label: 'HR', width: 36 },
                { label: 'RBI', width: 40 },
                { label: 'SB', width: 36 },
                { label: 'AVG', width: 52 },
                { label: 'OBP', width: 52 },
                { label: 'SLG', width: 52 },
                { label: 'OPS', width: 52 },
              ]}
              rows={batRows}
            />
          </View>
        ) : null}
        {pitRows.length > 0 ? (
          <View style={styles.section}>
            <ThemedText type="subtitle" accessibilityRole="header">
              Pitching
            </ThemedText>
            <StatTable
              title="Pitching by season"
              labelWidth={112}
              columns={[
                { label: 'G', width: 32 },
                { label: 'IP', width: 44 },
                { label: 'H', width: 36 },
                { label: 'ER*', width: 40 },
                { label: 'BB', width: 36 },
                { label: 'K', width: 36 },
                { label: 'ERA*', width: 52 },
                { label: 'WHIP', width: 52 },
              ]}
              rows={pitRows}
            />
            <ThemedText type="small" themeColor="onSurfaceVariant">
              * Earned runs are approximate.
            </ThemedText>
          </View>
        ) : null}
        <View style={styles.section}>
          <ThemedText type="subtitle" accessibilityRole="header">
            Game log
          </ThemedText>
          {logSeasonId === null ? (
            <ThemedText themeColor="onSurfaceVariant">{NO_GAMES_YET}</ThemedText>
          ) : (
            <>
              {logSeasonIds.length > 1 ? (
                <ChipGroup
                  label="Season"
                  options={logSeasonIds}
                  value={logSeasonId}
                  onChange={(next) => next && setPickedSeasonId(next)}
                  allowClear={false}
                  formatLabel={(sid) => {
                    const season = seasonList.find((s) => s.id === sid);
                    return season ? seasonChipText(season) : 'Unknown season';
                  }}
                />
              ) : null}
              <GameLog playerId={id} seasonId={logSeasonId} refetchRef={logRefetch} />
            </>
          )}
        </View>
      </>
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen
        options={{
          title: player.data ? `${player.data.firstName} ${player.data.lastName}` : 'Player',
          headerRight: isViewerOnly ? () => <ViewOnlyBadge /> : () => null,
        }}
      />
      <ScrollView
        testID="stats-scroll"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.page}
        refreshControl={<RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} />}>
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
  logRow: { minHeight: MIN_TOUCH, borderRadius: Spacing.sm, padding: Spacing.sm, gap: Spacing.xxs },
  logTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  pressed: { opacity: 0.6 },
});
