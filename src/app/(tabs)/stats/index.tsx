import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Stack, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { isSearching, SearchField, SearchResults } from '@/components/LeagueSearch';
import { FilterSheet } from '@/components/FilterSheet';
import { ViewOnlyBadge } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { WatchStar } from '@/components/WatchStar';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Card, ChipGroup, EmptyState, ListError, LoadingState, MIN_TOUCH, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { usePullRefresh } from '@/hooks/use-pull-refresh';
import { useElevation, useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { LEADER_CATEGORIES, topLeaders, type LeaderCategory } from '@/lib/leaders';
import { useLeague } from '@/lib/league-context';
import { usePermissions } from '@/lib/permissions';
import { useTeams, type Team } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { seasonChipText } from '@/lib/seasons';
import { useSeasons } from '@/lib/seasons-api';
import {
  STANDINGS_GROUPS,
  STAT_DEFINITIONS,
  type StandingsColumn,
  type StandingsGroupId,
} from '@/lib/stat-definitions';
import { fmtEra, fmtGb, fmtIp, fmtPct, fmtRate } from '@/lib/stat-format';
import {
  usePitcherWatchlist,
  useSeasonBatting,
  useSeasonPitching,
  useSearchPlayers,
  useStandings,
  useToggleWatch,
  type BattingLine,
  type PitchingLine,
  type StandingRow,
} from '@/lib/stats-api';
import { watchlistRows, type WatchlistRow } from '@/lib/watchlist';

export const NO_GAMES_TITLE = 'No finished games yet';
export const STATS_ERROR = "Couldn't load the stats.";

const record = (w: number, l: number, t: number) => `${w}-${l}-${t}`;

function cell(row: StandingRow, key: StandingsColumn): string {
  switch (key) {
    case 'W':
      return String(row.w);
    case 'L':
      return String(row.l);
    case 'T':
      return String(row.t);
    case 'PCT':
      return fmtPct(row.pct);
    case 'GB':
      return fmtGb(row.gb);
    case 'RS':
      return String(row.rs);
    case 'RA':
      return String(row.ra);
    case 'DIFF':
      return row.runDiff > 0 ? `+${row.runDiff}` : String(row.runDiff);
    case 'STRK':
      return row.streak ?? '—';
    case 'HOME':
      return record(row.homeW, row.homeL, row.homeT);
    case 'AWAY':
      return record(row.awayW, row.awayL, row.awayT);
  }
}

/** A cell that reads as bad news: a negative differential or a losing streak (the sign and the L say it too). */
function isBad(row: StandingRow, key: StandingsColumn): boolean {
  return (key === 'DIFF' && row.runDiff < 0) || (key === 'STRK' && (row.streak ?? '').startsWith('L'));
}

/** Which abbreviation's meaning is open, and in which section it was tapped. */
type OpenDefinition = { key: string; where: 'standings' | 'leaders' } | null;

/** The one-line meaning of a tapped abbreviation, with a close button. */
function DefinitionPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const theme = useTheme();
  const def = STAT_DEFINITIONS[id];
  if (!def) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityLabel="Stat definition"
      style={[styles.definition, { backgroundColor: theme.surfaceContainerLowest, borderColor: theme.primaryContainer }]}>
      <View style={styles.flex}>
        <View style={styles.definitionTitle}>
          <ThemedText type="headlineSm" style={[styles.definitionKey, { color: theme.primary }]}>
            {id}
          </ThemedText>
          <ThemedText type="labelSm" style={{ color: theme.tertiaryContainer }}>
            {def.name}
          </ThemedText>
        </View>
        <ThemedText type="small">{def.text}</ThemedText>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close definition"
        onPress={onClose}
        style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
        <MaterialIcons name="close" size={20} color={theme.onSurfaceVariant} aria-hidden />
      </Pressable>
    </View>
  );
}

/** A tappable column abbreviation: a dotted underline says it opens a meaning. */
function ColumnName({
  id,
  open,
  onPress,
  color,
  style,
}: {
  id: string;
  open: boolean;
  onPress: () => void;
  color: string;
  style?: object;
}) {
  const theme = useTheme();
  const name = STAT_DEFINITIONS[id]?.name ?? id;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${id}: ${name}. Tap for its meaning.`}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.columnName,
        style,
        open && { backgroundColor: theme.primaryFixed },
        pressed && styles.pressed,
      ]}>
      <ThemedText type="labelSm" style={[styles.underline, { color: open ? theme.onPrimaryFixed : color }]}>
        {id}
      </ThemedText>
    </Pressable>
  );
}

/**
 * The standings (D-83): rank and team stay put, and the other columns come in three sets (Record,
 * Runs, Streak & splits) picked with a segmented control, so the table never scrolls sideways. Every column
 * name opens its one-line meaning below the table.
 */
function StandingsTable({
  rows,
  teams,
  onOpen,
  openId,
  onToggle,
  onGroupChange,
}: {
  rows: StandingRow[];
  teams: Map<string, Team>;
  onOpen: (teamId: string) => void;
  openId: string | null;
  onToggle: (id: string) => void;
  /** Another column set: a meaning open for a column that is no longer shown closes. */
  onGroupChange: () => void;
}) {
  const theme = useTheme();
  const { cardBorderWidth, shadowCard } = useElevation();
  const [groupId, setGroupId] = useState<StandingsGroupId>('record');
  const group = STANDINGS_GROUPS.find((g) => g.id === groupId) ?? STANDINGS_GROUPS[0];
  return (
    <View style={styles.section}>
      <View accessibilityRole="tablist" accessibilityLabel="Column set" style={[styles.segments, { backgroundColor: theme.surfaceVariant }]}>
        {STANDINGS_GROUPS.map((g) => {
          const selected = g.id === group.id;
          return (
            <Pressable
              key={g.id}
              accessibilityRole="tab"
              accessibilityLabel={g.label}
              accessibilityState={{ selected }}
              onPress={() => {
                if (g.id !== group.id) onGroupChange();
                setGroupId(g.id);
              }}
              style={[
                styles.segment,
                selected && { backgroundColor: theme.surfaceContainerLowest, boxShadow: shadowCard },
              ]}>
              <ThemedText
                type="labelMd"
                style={[styles.segmentText, { color: selected ? theme.onSurface : theme.onSurfaceVariant }]}>
                {g.label}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
      <View
        accessibilityLabel="Standings table"
        style={[
          styles.table,
          { backgroundColor: theme.surfaceContainerLowest, borderColor: theme.chalkLine, borderWidth: cardBorderWidth },
        ]}>
        <View style={[styles.tableRow, styles.headRow, { backgroundColor: theme.primaryContainer }]}>
          <ThemedText type="labelSm" style={[styles.rank, { color: theme.onPrimaryFill }]}>
            #
          </ThemedText>
          <ThemedText type="labelSm" style={[styles.teamCol, { color: theme.onPrimaryFill }]}>
            Team
          </ThemedText>
          {group.columns.map((c, i) => (
            <ColumnName
              key={c}
              id={c}
              open={openId === c}
              onPress={() => onToggle(c)}
              color={theme.onPrimaryFill}
              style={{ width: group.widths[i] }}
            />
          ))}
        </View>
        {rows.map((row, index) => {
          const team = teams.get(row.teamId);
          const name = team?.name ?? 'Unknown team';
          const leader = row.rank === 1;
          return (
            <Pressable
              key={row.teamId}
              accessibilityRole="button"
              accessibilityLabel={`${name}, rank ${row.rank}, ${row.w} wins, ${row.l} losses`}
              onPress={() => onOpen(row.teamId)}
              style={({ pressed }) => [
                styles.tableRow,
                styles.bodyRow,
                { backgroundColor: index % 2 === 0 ? theme.surfaceContainerLowest : theme.surfaceContainer },
                pressed && { backgroundColor: theme.surfaceContainerHigh },
              ]}>
              <View style={styles.rank}>
                <View style={[styles.rankBadge, leader && { backgroundColor: theme.trophyGold }]}>
                  <ThemedText
                    type="labelMd"
                    style={[styles.tabular, { color: leader ? theme.onTrophyGold : theme.onSurfaceVariant, fontWeight: '700' }]}>
                    {row.rank}
                  </ThemedText>
                </View>
              </View>
              <View style={styles.teamCol}>
                <TeamBadge team={team ?? { name }} size="xs" />
                <ThemedText type="headlineSm" numberOfLines={1} style={styles.teamName}>
                  {team?.shortName ?? name}
                </ThemedText>
              </View>
              {group.columns.map((c, i) => {
                const bad = isBad(row, c);
                return (
                  <View
                    key={c}
                    style={[styles.numCell, { width: group.widths[i] }, openId === c && { backgroundColor: theme.primaryFixed }]}>
                    <ThemedText
                      type="small"
                      style={[
                        styles.tabular,
                        bad && { color: theme.secondary, fontWeight: '700' },
                        openId === c && !bad && { color: theme.onPrimaryFixed },
                      ]}>
                      {cell(row, c)}
                    </ThemedText>
                  </View>
                );
              })}
            </Pressable>
          );
        })}
      </View>
    </View>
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
  open,
  onToggle,
}: {
  category: LeaderCategory;
  lines: LeaderLine[];
  teams: Map<string, Team>;
  onOpen: (playerId: string) => void;
  open: boolean;
  onToggle: () => void;
}) {
  const theme = useTheme();
  return (
    <Card style={styles.card}>
      <View accessibilityRole="header" style={styles.leaderHead}>
        <ColumnName
          id={category.label}
          open={open}
          onPress={onToggle}
          color={theme.tertiaryContainer}
          style={styles.leaderName}
        />
        {category.id === 'era' ? (
          <ThemedText type="labelSm" style={{ color: theme.tertiaryContainer }}>
            *
          </ThemedText>
        ) : null}
      </View>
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
            <ThemedText type="small" themeColor="onSurfaceVariant" style={[styles.leaderRank, styles.tabular]}>
              {i + 1}
            </ThemedText>
            {team ? <TeamBadge team={team} size="xs" /> : null}
            <ThemedText type="small" numberOfLines={1} style={styles.flexShrink}>
              {line.name}
            </ThemedText>
            <ThemedText type="headlineSm" style={[styles.leaderValue, styles.tabular]}>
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
      {open ? <DefinitionPanel id={category.label} onClose={onToggle} /> : null}
    </Card>
  );
}

/** The member's starred players with this season's line (D-146). Hidden while nobody is starred. */
function WatchlistSection({
  rows,
  teams,
  onOpen,
  onUnwatch,
}: {
  rows: WatchlistRow[];
  teams: Map<string, Team>;
  onOpen: (id: string) => void;
  onUnwatch: (id: string) => void;
}) {
  const theme = useTheme();
  if (rows.length === 0) return null;
  return (
    <View style={styles.section}>
      <ThemedText type="subtitle" accessibilityRole="header">
        Your watchlist
      </ThemedText>
      {rows.map((r) => {
        const team = r.teamId ? teams.get(r.teamId) : undefined;
        return (
          <View key={r.playerId} style={[styles.watchRow, { backgroundColor: theme.surfaceContainer }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${r.name}, ${r.summary}`}
              onPress={() => onOpen(r.playerId)}
              style={({ pressed }) => [styles.watchBody, pressed && styles.pressed]}>
              <View style={styles.watchTop}>
                {team ? <TeamBadge team={team} /> : null}
                <ThemedText type="smallBold" numberOfLines={1} style={styles.flexShrink}>
                  {r.name}
                </ThemedText>
              </View>
              <ThemedText type="small" themeColor="onSurfaceVariant">
                {r.summary}
              </ThemedText>
            </Pressable>
            <WatchStar name={r.name} watched onToggle={() => onUnwatch(r.playerId)} />
          </View>
        );
      })}
    </View>
  );
}

/**
 * Standings and leaders for one season (games that are final or forfeited). The current season by
 * default; anyone can pick another live season. Rows open a team's or a player's stats page.
 */
function StatsContent() {
  const router = useRouter();
  const theme = useTheme();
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
  const [definition, setDefinition] = useState<OpenDefinition>(null);
  const toggleDefinition = (key: string, where: 'standings' | 'leaders') =>
    setDefinition((open) => (open && open.key === key && open.where === where ? null : { key, where }));
  const openIn = (where: 'standings' | 'leaders') => (definition?.where === where ? definition.key : null);
  const seasonList = seasons.data ?? [];
  // A pick from another league (before a switch) is not in this league's list: ignore it.
  const validPick = seasonList.some((x) => x.id === pickedSeasonId) ? pickedSeasonId : null;
  const seasonId = validPick ?? currentSeason.data?.id ?? null;
  const ready = currentSeason.isSuccess || currentSeason.isError;

  const standings = useStandings(ready ? seasonId : null);
  const batting = useSeasonBatting(ready ? seasonId : null);
  const pitching = useSeasonPitching(ready ? seasonId : null);

  const watchlist = usePitcherWatchlist();
  const toggleWatch = useToggleWatch();
  const watchedCount = watchlist.data?.size ?? 0;
  // The search list also names the starred players, so it is fetched while anyone is starred.
  const players = useSearchPlayers({ enabled: searching || watchedCount > 0 });
  const refresh = usePullRefresh(() => [teams.refetch, ...(searching ? [players.refetch] : []), ...(ready && seasonId ? [standings.refetch, batting.refetch, pitching.refetch] : [])]);
  const teamMap = new Map((teams.data ?? []).map((t) => [t.id, t]));

  // The season is the only filter; the current season is its default, so it counts as off.
  const seasonPicker =
    seasonList.length > 1 ? (
      <FilterSheet activeCount={validPick && validPick !== currentSeason.data?.id ? 1 : 0}>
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
      </FilterSheet>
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
    body = <EmptyState title="No current season" body="Stats show up once an owner sets up a season." />;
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
    const watched = watchlistRows(watchlist.data ?? new Set(), players.data ?? [], batting.data, pitching.data);
    body = (
      <>
        <WatchlistSection
          rows={watched}
          teams={teamMap}
          onOpen={(id) => router.push(`/stats/player/${id}` as Href)}
          onUnwatch={(id) => toggleWatch.mutate({ playerId: id, watch: false })}
        />
        <View style={styles.section}>
          <ThemedText type="subtitle" accessibilityRole="header">
            Standings
          </ThemedText>
          <StandingsTable
            rows={standings.data}
            teams={teamMap}
            onOpen={(id) => router.push(`/stats/team/${id}` as Href)}
            openId={openIn('standings')}
            onToggle={(key) => toggleDefinition(key, 'standings')}
            onGroupChange={() => setDefinition((open) => (open?.where === 'standings' ? null : open))}
          />
          {openIn('standings') ? (
            <DefinitionPanel id={openIn('standings') ?? ''} onClose={() => setDefinition(null)} />
          ) : (
            <View style={styles.hint}>
              <MaterialIcons name="touch-app" size={16} color={theme.onSurfaceVariant} aria-hidden />
              <ThemedText type="bodySm" themeColor="onSurfaceVariant">
                Tap a column name to see what it means.
              </ThemedText>
            </View>
          )}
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
                open={openIn('leaders') === category.label}
                onToggle={() => toggleDefinition(category.label, 'leaders')}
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
  segments: {
    height: 44,
    padding: Spacing.xs,
    borderRadius: Radius.default,
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  segment: { flex: 1, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  segmentText: { fontWeight: '700', fontSize: 13 },
  table: { borderRadius: Radius.default, overflow: 'hidden' },
  tableRow: { flexDirection: 'row', alignItems: 'stretch' },
  headRow: { height: 44 },
  bodyRow: { minHeight: MIN_TOUCH },
  rank: { width: 40, alignItems: 'center', justifyContent: 'center', textAlign: 'center', alignSelf: 'center' },
  rankBadge: { width: 24, height: 24, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  teamCol: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: Spacing.xs, alignSelf: 'center' },
  teamName: { flexShrink: 1, fontSize: 15, lineHeight: 20 },
  columnName: { minHeight: 44, minWidth: 32, paddingHorizontal: Spacing.sm, justifyContent: 'center', alignItems: 'flex-end' },
  underline: { textDecorationLine: 'underline', textDecorationStyle: 'dotted' },
  numCell: { alignItems: 'flex-end', justifyContent: 'center', paddingRight: Spacing.sm },
  tabular: { fontVariant: ['tabular-nums'] },
  definition: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    borderRadius: Radius.default,
    borderWidth: 1.5,
    paddingVertical: 12,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.sm,
  },
  definitionTitle: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.sm, marginBottom: Spacing.xs },
  definitionKey: { fontWeight: '800' },
  close: { width: MIN_TOUCH, height: MIN_TOUCH, marginTop: -12, alignItems: 'center', justifyContent: 'center' },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pressed: { opacity: 0.6 },
  watchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Spacing.sm,
    paddingRight: Spacing.xs,
    minHeight: MIN_TOUCH,
  },
  watchBody: { flex: 1, padding: Spacing.sm, gap: Spacing.xxs },
  watchTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  card: { paddingHorizontal: Spacing.md, paddingTop: Spacing.xs, paddingBottom: Spacing.sm },
  leaderName: { paddingHorizontal: 0, alignItems: 'flex-start' },
  leaderHead: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  leaderRow: { minHeight: MIN_TOUCH, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  leaderRank: { width: 20 },
  leaderValue: { marginLeft: 'auto', fontWeight: '800' },
});

/** The stats tab: its screen. */
export default function StatsScreen() {
  return (
    <StatsContent />
  );
}
