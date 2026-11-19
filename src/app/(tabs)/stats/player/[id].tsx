import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { PitchChart } from '@/components/PitchChart';
import { ViewOnlyBadge } from '@/components/role-ui';
import { StatTable, type StatRow } from '@/components/stat-table';
import { TeamBadge } from '@/components/TeamBadge';
import { WatchStar } from '@/components/WatchStar';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ChipGroup, EmptyState, ErrorText, ListError, LoadingState, MIN_TOUCH } from '@/components/ui';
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
  usePitcherWatchlist,
  usePitchLocations,
  usePlayerSeasonLines,
  useToggleWatch,
  type BatTotals,
  type FieldTotals,
  type PitTotals,
} from '@/lib/stats-api';

export const PLAYER_STATS_ERROR = "Couldn't load this player's stats.";
export const NO_GAMES_YET = 'No games yet';

// D-148: every counted column the stats views carry.
const BAT_COLUMNS = [
  { label: 'G', width: 32 },
  { label: 'PA', width: 40 },
  { label: 'AB', width: 40 },
  { label: 'H', width: 36 },
  { label: '2B', width: 36 },
  { label: '3B', width: 36 },
  { label: 'HR', width: 36 },
  { label: 'RBI', width: 40 },
  { label: 'BB', width: 36 },
  { label: 'K', width: 36 },
  { label: 'HBP', width: 40 },
  { label: 'SB', width: 36 },
  { label: 'CS', width: 36 },
  { label: 'AVG', width: 52 },
  { label: 'OBP', width: 52 },
  { label: 'SLG', width: 52 },
  { label: 'OPS', width: 52 },
];
const batCells = (b: BatTotals) => [
  String(b.g), String(b.pa), String(b.ab), String(b.h), String(b.doubles), String(b.triples), String(b.hr),
  String(b.rbi), String(b.bb), String(b.k), String(b.hbp), String(b.sb), String(b.cs),
  fmtRate(b.avg), fmtRate(b.obp), fmtRate(b.slg), fmtRate(b.ops),
];
const PIT_COLUMNS = [
  { label: 'G', width: 32 },
  { label: 'IP', width: 44 },
  { label: 'BF', width: 40 },
  { label: 'H', width: 36 },
  { label: 'R', width: 36 },
  { label: 'ER*', width: 40 },
  { label: 'BB', width: 36 },
  { label: 'K', width: 36 },
  { label: 'WP', width: 40 },
  { label: 'BK', width: 40 },
  { label: 'PIT', width: 44 },
  { label: 'ERA*', width: 52 },
  { label: 'WHIP', width: 52 },
];
const pitCells = (p: PitTotals) => [
  String(p.g), fmtIp(p.outsRecorded), String(p.bf), String(p.h), String(p.r), String(p.er), String(p.bb),
  String(p.k), String(p.wp), String(p.bk), String(p.pitches), fmtEra(p.era), fmtEra(p.whip),
];
const FIELD_COLUMNS = [
  { label: 'PO', width: 40 },
  { label: 'A', width: 36 },
  { label: 'E', width: 36 },
  { label: 'PB', width: 36 },
  { label: 'FPCT', width: 56 },
];
const fieldCells = (f: FieldTotals) => {
  const chances = f.po + f.a + f.e;
  return [String(f.po), String(f.a), String(f.e), String(f.pb), chances > 0 ? fmtRate((f.po + f.a) / chances) : '–'];
};

/** Where this pitcher's marked pitches crossed the plate, in one season (D-148). */
function PitchLocations({ playerId, seasonId }: { playerId: string; seasonId: string }) {
  const locations = usePitchLocations(playerId, { seasonId });
  if (locations.isError) {
    return (
      <ListError
        message={friendlyLoadError(locations.error, PLAYER_STATS_ERROR)}
        onRetry={() => void locations.refetch()}
      />
    );
  }
  if (locations.isPending || !locations.data) return <LoadingState />;
  return <PitchChart pitches={locations.data} />;
}

/** The game log for one season: a row per counted game, opening the player's game (D-147). */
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
        onPress={() => router.push(`/stats/player-game/${playerId}/${g.gameId}` as Href)}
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
  const watchlist = usePitcherWatchlist();
  const toggleWatch = useToggleWatch();
  const watched = watchlist.data?.has(id) ?? false;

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
    // A season per row (a player who changed teams mid-season has their teams' lines added).
    const fieldBySeason = new Map<string, FieldTotals>();
    for (const f of lines.data.fielding) {
      const t = fieldBySeason.get(f.seasonId) ?? { po: 0, a: 0, e: 0, pb: 0 };
      fieldBySeason.set(f.seasonId, { po: t.po + f.po, a: t.a + f.a, e: t.e + f.e, pb: t.pb + f.pb });
    }
    const fieldSeasons = [...fieldBySeason.keys()].sort((a, b) => order(a) - order(b));
    const fieldRows: StatRow[] = fieldSeasons.map((sid) => ({
      key: sid,
      label: seasonName(sid),
      cells: fieldCells(fieldBySeason.get(sid) as FieldTotals),
    }));
    if (fieldSeasons.length > 0) {
      const all = [...fieldBySeason.values()].reduce(
        (t, f) => ({ po: t.po + f.po, a: t.a + f.a, e: t.e + f.e, pb: t.pb + f.pb }),
        { po: 0, a: 0, e: 0, pb: 0 }
      );
      fieldRows.push({ key: 'career', label: 'Career', cells: fieldCells(all) });
    }

    body = (
      <>
        <View style={styles.nameRow}>
          <ThemedText type="subtitle" accessibilityRole="header" style={styles.flexShrink}>
            {player.data.firstName} {player.data.lastName}
          </ThemedText>
          {/* The same watchlist as Pitcher availability and the Stats tab (D-146). */}
          <WatchStar
            name={`${player.data.firstName} ${player.data.lastName}`}
            watched={watched}
            onToggle={() => toggleWatch.mutate({ playerId: id, watch: !watched })}
          />
        </View>
        {toggleWatch.isError ? <ErrorText>Could not update your watchlist. Try again.</ErrorText> : null}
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
              columns={BAT_COLUMNS}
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
              columns={PIT_COLUMNS}
              rows={pitRows}
            />
            <ThemedText type="small" themeColor="onSurfaceVariant">
              * Earned runs are approximate. PIT is pitches thrown.
            </ThemedText>
          </View>
        ) : null}
        {fieldRows.length > 0 ? (
          <View style={styles.section}>
            <ThemedText type="subtitle" accessibilityRole="header">
              Fielding
            </ThemedText>
            <StatTable title="Fielding by season" labelWidth={112} columns={FIELD_COLUMNS} rows={fieldRows} />
            <ThemedText type="small" themeColor="onSurfaceVariant">
              PB is passed balls while catching.
            </ThemedText>
          </View>
        ) : null}
        {pitRows.length > 0 && logSeasonId ? (
          <View style={styles.section}>
            <ThemedText type="subtitle" accessibilityRole="header">
              Pitch locations
            </ThemedText>
            <ThemedText type="small" themeColor="onSurfaceVariant">
              {seasonName(logSeasonId)}, every game. Pick another season under Game log.
            </ThemedText>
            <PitchLocations playerId={id} seasonId={logSeasonId} />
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
  nameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.sm },
  logRow: { minHeight: MIN_TOUCH, borderRadius: Spacing.sm, padding: Spacing.sm, gap: Spacing.xxs },
  logTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  pressed: { opacity: 0.6 },
});
