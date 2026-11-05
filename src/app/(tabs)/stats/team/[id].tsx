import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { FilterSheet } from '@/components/FilterSheet';
import { ViewOnlyBadge } from '@/components/role-ui';
import { StatTable } from '@/components/stat-table';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ChipGroup, EmptyState, ListError, LoadingState, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { friendlyLoadError } from '@/lib/friendly-error';
import { usePermissions } from '@/lib/permissions';
import { useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { seasonChipText } from '@/lib/seasons';
import { useSeasons } from '@/lib/seasons-api';
import { fmtEra, fmtIp, fmtRate } from '@/lib/stat-format';
import { useSeasonBatting, useSeasonPitching, useStandings, useTeamSeasonStats } from '@/lib/stats-api';

export const TEAM_STATS_ERROR = "Couldn't load this team's stats.";

/** A team's record, team totals and roster stat lines for one season (final or forfeited games). */
export default function TeamStatsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { isViewerOnly } = usePermissions();
  const currentSeason = useCurrentSeason();
  const seasons = useSeasons();
  const teams = useTeams();
  const [pickedSeasonId, setPickedSeasonId] = useState<string | null>(null);
  const seasonList = seasons.data ?? [];
  const validPick = seasonList.some((x) => x.id === pickedSeasonId) ? pickedSeasonId : null;
  const seasonId = validPick ?? currentSeason.data?.id ?? null;
  const ready = currentSeason.isSuccess || currentSeason.isError;

  const standings = useStandings(ready ? seasonId : null);
  const totals = useTeamSeasonStats(ready ? seasonId : null, id);
  const batting = useSeasonBatting(ready ? seasonId : null);
  const pitching = useSeasonPitching(ready ? seasonId : null);

  // A refetch ignores `enabled`, so a query with no season to read is left out.
  const refresh = usePullRefresh(() => [
    teams.refetch,
    ...(ready && seasonId ? [standings.refetch, totals.refetch, batting.refetch, pitching.refetch] : []),
  ]);
  const team = (teams.data ?? []).find((t) => t.id === id);
  const failed = [currentSeason, teams, standings, totals, batting, pitching].find((q) => q.isError);

  let body;
  if (!ready || currentSeason.isPending || teams.isPending) {
    body = <LoadingState />;
  } else if (failed) {
    body = (
      <ListError
        message={friendlyLoadError(failed.error, TEAM_STATS_ERROR)}
        onRetry={() => {
          void currentSeason.refetch();
          void teams.refetch();
          void standings.refetch();
          void totals.refetch();
          void batting.refetch();
          void pitching.refetch();
        }}
      />
    );
  } else if (!team) {
    body = <EmptyState title="Team not found" body="This team is not in the league you are working in." />;
  } else if (seasonId === null) {
    body = <EmptyState title="No current season" body="Stats show up once an owner sets up a season." />;
  } else if (!standings.data || !batting.data || !pitching.data || totals.isPending) {
    body = <LoadingState />;
  } else {
    const row = standings.data.find((s) => s.teamId === id);
    const t = totals.data;
    const hitters = batting.data.filter((b) => b.teamId === id).sort((a, b) => a.name.localeCompare(b.name));
    const arms = pitching.data.filter((p) => p.teamId === id).sort((a, b) => a.name.localeCompare(b.name));
    const record = row ? `${row.w}-${row.l}-${row.t}` : '0-0-0';
    body = (
      <>
        <View style={styles.header}>
          <TeamBadge team={team} size="md" />
          <View style={styles.flexShrink}>
            <ThemedText type="subtitle" accessibilityRole="header">
              {team.name}
            </ThemedText>
            <ThemedText themeColor="onSurfaceVariant">
              {row ? `Rank ${row.rank} · ` : ''}Record {record}
            </ThemedText>
          </View>
        </View>
        <SecondaryButton
          label="Pitcher availability"
          onPress={() => router.push(`/stats/pitchers?teamId=${id}` as Href)}
        />
        {!t && hitters.length === 0 && arms.length === 0 ? (
          <EmptyState title="No finished games yet" body="Team stats appear once one of its games is final." />
        ) : (
          <>
            {t ? (
              <>
                <View style={styles.section}>
                  <ThemedText type="subtitle" accessibilityRole="header">
                    Team batting
                  </ThemedText>
                  <StatTable
                    title="Team batting table"
                    labelWidth={56}
                    columns={[
                      { label: 'GP', width: 36 },
                      { label: 'AB', width: 40 },
                      { label: 'H', width: 36 },
                      { label: 'HR', width: 36 },
                      { label: 'BB', width: 36 },
                      { label: 'K', width: 36 },
                      { label: 'SB', width: 36 },
                      { label: 'AVG', width: 52 },
                      { label: 'OBP', width: 52 },
                      { label: 'SLG', width: 52 },
                    ]}
                    rows={[
                      {
                        key: 'team',
                        label: 'Team',
                        cells: [
                          String(t.gp), String(t.ab), String(t.h), String(t.hr), String(t.bb), String(t.k),
                          String(t.sb), fmtRate(t.avg), fmtRate(t.obp), fmtRate(t.slg),
                        ],
                      },
                    ]}
                  />
                </View>
                <View style={styles.section}>
                  <ThemedText type="subtitle" accessibilityRole="header">
                    Team pitching
                  </ThemedText>
                  <StatTable
                    title="Team pitching table"
                    labelWidth={56}
                    columns={[
                      { label: 'IP', width: 44 },
                      { label: 'ER*', width: 40 },
                      { label: 'ERA*', width: 52 },
                      { label: 'WHIP', width: 52 },
                      { label: 'E', width: 36 },
                    ]}
                    rows={[
                      {
                        key: 'team',
                        label: 'Team',
                        cells: [fmtIp(t.outsPitched), String(t.er), fmtEra(t.era), fmtEra(t.whip), String(t.errors)],
                      },
                    ]}
                  />
                </View>
              </>
            ) : null}
            <View style={styles.section}>
              <ThemedText type="subtitle" accessibilityRole="header">
                Batting
              </ThemedText>
              {hitters.length === 0 ? (
                <ThemedText themeColor="onSurfaceVariant">No batting lines yet.</ThemedText>
              ) : (
                <StatTable
                  title="Roster batting table"
                  columns={[
                    { label: 'G', width: 32 },
                    { label: 'AB', width: 40 },
                    { label: 'H', width: 36 },
                    { label: 'HR', width: 36 },
                    { label: 'RBI', width: 40 },
                    { label: 'AVG', width: 52 },
                    { label: 'OBP', width: 52 },
                    { label: 'SLG', width: 52 },
                    { label: 'OPS', width: 52 },
                  ]}
                  rows={hitters.map((b) => ({
                    key: b.playerId,
                    label: b.name,
                    accessibilityLabel: `${b.name} batting, ${fmtRate(b.avg)}`,
                    onPress: () => router.push(`/stats/player/${b.playerId}` as Href),
                    cells: [
                      String(b.g), String(b.ab), String(b.h), String(b.hr), String(b.rbi),
                      fmtRate(b.avg), fmtRate(b.obp), fmtRate(b.slg), fmtRate(b.ops),
                    ],
                  }))}
                />
              )}
            </View>
            <View style={styles.section}>
              <ThemedText type="subtitle" accessibilityRole="header">
                Pitching
              </ThemedText>
              {arms.length === 0 ? (
                <ThemedText themeColor="onSurfaceVariant">No pitching lines yet.</ThemedText>
              ) : (
                <>
                  <StatTable
                    title="Roster pitching table"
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
                    rows={arms.map((p) => ({
                      key: p.playerId,
                      label: p.name,
                      accessibilityLabel: `${p.name} pitching, ${fmtEra(p.era)} ERA, approximate`,
                      onPress: () => router.push(`/stats/player/${p.playerId}` as Href),
                      cells: [
                        String(p.g), fmtIp(p.outsRecorded), String(p.h), String(p.er), String(p.bb),
                        String(p.k), fmtEra(p.era), fmtEra(p.whip),
                      ],
                    }))}
                  />
                  <ThemedText type="small" themeColor="onSurfaceVariant">
                    * Earned runs are approximate.
                  </ThemedText>
                </>
              )}
            </View>
          </>
        )}
      </>
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen
        options={{ title: team?.name ?? 'Team', headerRight: isViewerOnly ? () => <ViewOnlyBadge /> : () => null }}
      />
      <ScrollView
        testID="stats-scroll"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.page}
        refreshControl={<RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} />}>
        {seasonList.length > 1 ? (
          <FilterSheet activeCount={validPick && validPick !== currentSeason.data?.id ? 1 : 0}>
            <ChipGroup
            label="Season"
            options={seasonList.map((s) => s.id)}
            value={seasonId}
            onChange={(next) => next && setPickedSeasonId(next)}
            allowClear={false}
            formatLabel={(sid) => {
              const season = seasonList.find((s) => s.id === sid);
              return season ? seasonChipText(season) : sid;
            }}
            />
          </FilterSheet>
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
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  section: { gap: Spacing.sm },
});
