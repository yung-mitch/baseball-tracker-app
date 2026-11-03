import { WithActiveLeague } from '@/components/EmptyOrganization';
import { Stack, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { isSearching, SearchField, SearchResults } from '@/components/LeagueSearch';
import { ViewOnlyBadge } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ChipGroup, EmptyState, ListError, LoadingState, MIN_TOUCH, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { LEADER_CATEGORIES, topLeaders, type LeaderCategory } from '@/lib/leaders';
import { useLeague } from '@/lib/league-context';
import { usePermissions } from '@/lib/permissions';
import { useTeams, type Team } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { seasonChipText } from '@/lib/seasons';
import { useSeasons } from '@/lib/seasons-api';
import { fmtEra, fmtGb, fmtIp, fmtPct, fmtRate } from '@/lib/stat-format';
import {
  useSeasonBatting,
  useSeasonPitching,
  useSearchPlayers,
  useStandings,
  type BattingLine,
  type PitchingLine,
  type StandingRow,
} from '@/lib/stats-api';

export const NO_GAMES_TITLE = 'No finished games yet';
export const STATS_ERROR = "Couldn't load the stats.";

const COLUMNS = [
  { key: 'w', label: 'W', width: 32 },
  { key: 'l', label: 'L', width: 32 },
  { key: 't', label: 'T', width: 32 },
  { key: 'pct', label: 'PCT', width: 52 },
  { key: 'gb', label: 'GB', width: 40 },
  { key: 'rs', label: 'RS', width: 36 },
  { key: 'ra', label: 'RA', width: 36 },
  { key: 'diff', label: 'DIFF', width: 44 },
  { key: 'strk', label: 'STRK', width: 44 },
] as const;

function cell(row: StandingRow, key: (typeof COLUMNS)[number]['key']): string {
  switch (key) {
    case 'w':
      return String(row.w);
    case 'l':
      return String(row.l);
    case 't':
      return String(row.t);
    case 'pct':
      return fmtPct(row.pct);
    case 'gb':
      return fmtGb(row.gb);
    case 'rs':
      return String(row.rs);
    case 'ra':
      return String(row.ra);
    case 'diff':
      return row.runDiff > 0 ? `+${row.runDiff}` : String(row.runDiff);
    case 'strk':
      return row.streak ?? '—';
  }
}

const record = (w: number, l: number, t: number) => `${w}-${l}-${t}`;

/** The standings. The table scrolls sideways on its own so the page never does. */
function StandingsTable({
  rows,
  teams,
  onOpen,
}: {
  rows: StandingRow[];
  teams: Map<string, Team>;
  onOpen: (teamId: string) => void;
}) {
  const theme = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator accessibilityLabel="Standings table">
      <View>
        <View style={styles.tableRow}>
          <ThemedText type="smallBold" themeColor="onSurfaceVariant" style={styles.rank}>
            #
          </ThemedText>
          <ThemedText type="smallBold" themeColor="onSurfaceVariant" style={styles.teamCol}>
            Team
          </ThemedText>
          {COLUMNS.map((c) => (
            <ThemedText
              key={c.key}
              type="smallBold"
              themeColor="onSurfaceVariant"
              style={[styles.num, { width: c.width }]}>
              {c.label}
            </ThemedText>
          ))}
        </View>
        {rows.map((row) => {
          const team = teams.get(row.teamId);
          const name = team?.name ?? 'Unknown team';
          return (
            <Pressable
              key={row.teamId}
              accessibilityRole="button"
              accessibilityLabel={`${name}, rank ${row.rank}, ${row.w} wins, ${row.l} losses`}
              onPress={() => onOpen(row.teamId)}
              style={({ pressed }) => [
                styles.teamRow,
                { backgroundColor: theme.surfaceContainer },
                pressed && styles.pressed,
              ]}>
              <View style={styles.tableRow}>
                <ThemedText style={styles.rank}>{row.rank}</ThemedText>
                <View style={styles.teamCol}>
                  <TeamBadge team={team ?? { name }} />
                  <ThemedText type="small" numberOfLines={1} style={styles.flexShrink}>
                    {team?.shortName ?? name}
                  </ThemedText>
                </View>
                {COLUMNS.map((c) => (
                  <ThemedText key={c.key} style={[styles.num, { width: c.width }]}>
                    {cell(row, c.key)}
                  </ThemedText>
                ))}
              </View>
              <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.split}>
                Home {record(row.homeW, row.homeL, row.homeT)} · Away{' '}
                {record(row.awayW, row.awayL, row.awayT)}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

type LeaderLine = BattingLine | PitchingLine;

function leaderValue(category: LeaderCategory, line: LeaderLine): string {
  const v = (line as unknown as Record<string, number | null>)[category.field];
  switch (category.id) {
    case 'avg':
    case 'obp':
    case 'ops':
      return fmtRate(v);
    case 'era':
    case 'whip':
      return fmtEra(v);
    case 'ip':
      return fmtIp(v);
    default:
      return String(v ?? '—');
  }
}

function LeaderCard({
  category,
  lines,
  teams,
  onOpen,
}: {
  category: LeaderCategory;
  lines: LeaderLine[];
  teams: Map<string, Team>;
  onOpen: (playerId: string) => void;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.surfaceContainer }]}>
      <ThemedText type="smallBold" accessibilityRole="header">
        {category.id === 'era' ? 'ERA*' : category.label}
      </ThemedText>
      {lines.map((line, i) => {
        const value = leaderValue(category, line);
        const team = line.teamId ? teams.get(line.teamId) : undefined;
        return (
          <Pressable
            key={line.playerId}
            accessibilityRole="button"
            accessibilityLabel={`${category.label} leader ${i + 1}, ${line.name}, ${value}${category.id === 'era' ? ', approximate' : ''}`}
            onPress={() => onOpen(line.playerId)}
            style={({ pressed }) => [styles.leaderRow, pressed && styles.pressed]}>
            <ThemedText themeColor="onSurfaceVariant" style={styles.rank}>
              {i + 1}
            </ThemedText>
            {team ? <TeamBadge team={team} /> : null}
            <ThemedText numberOfLines={1} style={styles.flexShrink}>
              {line.name}
            </ThemedText>
            <ThemedText type="smallBold" style={styles.leaderValue}>
              {value}
            </ThemedText>
          </Pressable>
        );
      })}
      {category.id === 'era' ? (
        <ThemedText type="small" themeColor="onSurfaceVariant">
          * Earned runs are approximate.
        </ThemedText>
      ) : null}
    </View>
  );
}

/**
 * Standings and leaders for one season (games that are final or forfeited). The current season by
 * default; anyone can pick another live season. Rows open a team's or a player's stats page.
 */
function StatsContent() {
  const router = useRouter();
  const { isViewerOnly } = usePermissions();
  const currentSeason = useCurrentSeason();
  const seasons = useSeasons();
  const teams = useTeams();
  const { activeLeague } = useLeague();
  const leagueId = activeLeague?.id ?? null;
  // The query remembers its league, so a league switch clears the search.
  const [typed, setTyped] = useState<{ leagueId: string | null; text: string }>({ leagueId, text: '' });
  const query = typed.leagueId === leagueId ? typed.text : '';
  // Drop the old league's text for good, so switching back does not restore it.
  if (typed.leagueId !== leagueId) setTyped({ leagueId, text: '' });
  const setQuery = (text: string) => setTyped({ leagueId, text });
  const searching = isSearching(query);
  const [pickedSeasonId, setPickedSeasonId] = useState<string | null>(null);
  const seasonList = seasons.data ?? [];
  // A pick from another league (before a switch) is not in this league's list: ignore it.
  const validPick = seasonList.some((x) => x.id === pickedSeasonId) ? pickedSeasonId : null;
  const seasonId = validPick ?? currentSeason.data?.id ?? null;
  const ready = currentSeason.isSuccess || currentSeason.isError;

  const standings = useStandings(ready ? seasonId : null);
  const batting = useSeasonBatting(ready ? seasonId : null);
  const pitching = useSeasonPitching(ready ? seasonId : null);

  const players = useSearchPlayers({ enabled: searching });
  const refresh = usePullRefresh(() => [teams.refetch, ...(searching ? [players.refetch] : []), ...(ready && seasonId ? [standings.refetch, batting.refetch, pitching.refetch] : [])]);
  const teamMap = new Map((teams.data ?? []).map((t) => [t.id, t]));

  const seasonPicker =
    seasonList.length > 1 ? (
      <View style={styles.section}>
        <ChipGroup
          label="Season"
          options={seasonList.map((s) => s.id)}
          value={seasonId}
          onChange={(next) => next && setPickedSeasonId(next)}
          allowClear={false}
          formatLabel={(id) => {
            const season = seasonList.find((s) => s.id === id);
            return season ? seasonChipText(season) : id;
          }}
        />
      </View>
    ) : null;

  const failed = [currentSeason, standings, batting, pitching, teams].find((q) => q.isError);
  let body;
  if (!ready || currentSeason.isPending) {
    body = <LoadingState />;
  } else if (failed) {
    body = (
      <ListError
        message={friendlyLoadError(failed.error, STATS_ERROR)}
        onRetry={() => {
          void standings.refetch();
          void batting.refetch();
          void pitching.refetch();
          void teams.refetch();
          void currentSeason.refetch();
        }}
      />
    );
  } else if (seasonId === null) {
    body = <EmptyState title="No current season" body="Stats show up once league staff set up a season." />;
  } else if (!standings.data || !batting.data || !pitching.data || teams.isPending) {
    body = <LoadingState />;
  } else if (standings.data.length === 0 && batting.data.length === 0 && pitching.data.length === 0) {
    body = (
      <EmptyState
        title={NO_GAMES_TITLE}
        body="Standings and leaders appear once a game in this season is final."
      />
    );
  } else {
    const sources = { batting: batting.data, pitching: pitching.data };
    const cards = LEADER_CATEGORIES.map((category) => ({
      category,
      lines: topLeaders<LeaderLine>(sources[category.source], category),
    })).filter((c) => c.lines.length > 0);
    body = (
      <>
        <View style={styles.section}>
          <ThemedText type="subtitle" accessibilityRole="header">
            Standings
          </ThemedText>
          <StandingsTable
            rows={standings.data}
            teams={teamMap}
            onOpen={(id) => router.push(`/stats/team/${id}` as Href)}
          />
        </View>
        <View style={styles.section}>
          <ThemedText type="subtitle" accessibilityRole="header">
            Leaders
          </ThemedText>
          {cards.length === 0 ? (
            <ThemedText themeColor="onSurfaceVariant">No leaders yet.</ThemedText>
          ) : (
            cards.map(({ category, lines }) => (
              <LeaderCard
                key={category.id}
                category={category}
                lines={lines}
                teams={teamMap}
                onOpen={(id) => router.push(`/stats/player/${id}` as Href)}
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
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.page}
        refreshControl={<RefreshControl refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} />}>
        <SearchField value={query} onChangeText={setQuery} />
        {seasonPicker}
        <SecondaryButton label="Pitcher availability" onPress={() => router.push('/stats/pitchers' as Href)} />
        {searching ? <SearchResults query={query} teams={teams.data ?? []} players={players} /> : body}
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
  tableRow: { flexDirection: 'row', alignItems: 'center' },
  teamRow: { minHeight: MIN_TOUCH, borderRadius: Spacing.sm, marginTop: Spacing.xs, paddingVertical: Spacing.xs },
  rank: { width: 28, textAlign: 'center' },
  teamCol: { width: 96, flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  num: { textAlign: 'center' },
  split: { paddingHorizontal: Spacing.sm },
  pressed: { opacity: 0.6 },
  card: { borderRadius: Spacing.sm, padding: Spacing.md, gap: Spacing.xs },
  leaderRow: { minHeight: MIN_TOUCH, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  leaderValue: { marginLeft: 'auto' },
});

/** The stats tab: its screen, or the empty-organization state when no league is active. */
export default function StatsScreen() {
  return (
    <WithActiveLeague>
      <StatsContent />
    </WithActiveLeague>
  );
}
