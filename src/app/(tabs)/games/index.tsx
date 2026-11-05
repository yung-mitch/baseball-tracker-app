import { Stack, useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, SectionList, StyleSheet, View } from 'react-native';

import { FilterSheet } from '@/components/FilterSheet';
import { ViewOnlyBadge } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  ChipGroup,
  EmptyState,
  groupedRowFrame,
  HeaderButton,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  StatusPill,
} from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';
import { STATUS_LABELS, useGames, type GameListItem } from '@/lib/games-api';
import { useLeagueDetails } from '@/lib/league-api';
import { usePermissions } from '@/lib/permissions';
import { useCurrentSeason } from '@/lib/season';
import { seasonChipText } from '@/lib/seasons';
import { useSeasons } from '@/lib/seasons-api';
import {
  filterGamesByTeam,
  firstUpcomingSectionIndex,
  fromUtcIso,
  isUsableTimeZone,
  scheduleSections,
  teamFilterOptions,
  timeLabel,
  UNSCHEDULED_TITLE,
  unusableTimeZoneMessage,
  type GameSection,
} from '@/lib/schedule';

/** A row's fixed height, so the list scrolls and jumps evenly (D-82). */
const ROW_HEIGHT = 84;

/** The status as a pill: the word carries the state; a live game is also filled clay. */
function StatusChip({ status }: { status: string }) {
  return <StatusPill label={STATUS_LABELS[status] ?? status} tone={status === 'in_progress' ? 'live' : 'neutral'} />;
}

/** One side: a small crest and the team name. */
function TeamLine({ team, name }: { team: GameListItem['homeTeam']; name: string }) {
  return (
    <View style={styles.teamLine}>
      <TeamBadge team={team} size="xs" />
      <ThemedText type="smallBold" style={styles.flexShrink} numberOfLines={1}>
        {name}
      </ThemedText>
    </View>
  );
}

/**
 * One game, as a compact row of a grouped list: the time (hour over AM/PM) on the left, both teams
 * with the venue under them, the status pill on the right. With `timeZone` null (this device can't
 * use the league's zone) it shows no time.
 */
function GameRow({
  game,
  timeZone,
  onPress,
  first,
  last,
  live,
}: {
  game: GameListItem;
  timeZone: string | null;
  onPress: () => void;
  first: boolean;
  last: boolean;
  live: boolean;
}) {
  const theme = useTheme();
  const { cardBorderWidth } = useElevation();
  const status = STATUS_LABELS[game.status] ?? game.status;
  const time = game.scheduledAt && timeZone ? timeLabel(fromUtcIso(game.scheduledAt, timeZone).time) : null;
  const [clock, meridiem] = time ? time.split(' ') : [null, null];
  const when = time ?? (game.scheduledAt ? null : UNSCHEDULED_TITLE);
  const label = [`${game.awayName} at ${game.homeName}`, status, when, game.venue].filter(Boolean).join(', ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        groupedRowFrame(theme, cardBorderWidth, { first, last, accent: live, pressed }),
      ]}>
      <View style={styles.when}>
        {clock ? (
          <>
            <ThemedText type="headlineSm" style={styles.clock}>
              {clock}
            </ThemedText>
            <ThemedText type="labelSm" themeColor="onSurfaceVariant">
              {meridiem}
            </ThemedText>
          </>
        ) : (
          <ThemedText type="labelSm" themeColor="onSurfaceVariant">
            {game.scheduledAt ? '—' : 'TBD'}
          </ThemedText>
        )}
      </View>
      <View style={styles.matchup}>
        <TeamLine team={game.awayTeam} name={game.awayName} />
        <TeamLine team={game.homeTeam} name={game.homeName} />
        <ThemedText type="bodySm" themeColor="onSurfaceVariant" numberOfLines={1}>
          {game.venue ?? ' '}
        </ThemedText>
      </View>
      <StatusChip status={game.status} />
    </Pressable>
  );
}

type Section = GameSection & { data: GameListItem[] };

/** How many times a scroll to the opening section is retried while the rows are still being measured. */
const MAX_SCROLL_RETRIES = 3;

/**
 * The games in sections (`scheduleSections`: "Live now" first, then by local date), with the team
 * filter (chosen in the screen's filter sheet). It opens once at the first section dated today or later (`firstUpcomingSectionIndex`),
 * unless a game is live. When this device can't use the league's zone it still lists every game,
 * without times, under a banner that says why.
 */
function GamesList({
  games,
  leagueZone,
  teamId,
  refreshing,
  onRefresh,
  onOpen,
}: {
  games: GameListItem[];
  leagueZone: string;
  teamId: string | null;
  refreshing: boolean;
  onRefresh: () => void;
  onOpen: (gameId: string) => void;
}) {
  const theme = useTheme();
  const listRef = useRef<SectionList<GameListItem, Section>>(null);
  const opened = useRef(false);
  const retries = useRef(0);

  const timeZone = isUsableTimeZone(leagueZone) ? leagueZone : null;
  const teams = teamFilterOptions(games);
  const picked = teams.some((t) => t.id === teamId) ? teamId : null;
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const sections: Section[] = scheduleSections(filterGamesByTeam(games, picked), timeZone).map((s) => ({
    ...s,
    data: s.games,
  }));
  const openAt = timeZone ? firstUpcomingSectionIndex(sections, fromUtcIso(new Date().toISOString(), timeZone).date) : 0;

  const scrollToOpening = () =>
    listRef.current?.scrollToLocation({ sectionIndex: openAt, itemIndex: 0, viewPosition: 0, animated: false });

  // Once, on first show: later refetches and filter changes leave the scroll where the user put it.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (openAt > 0) scrollToOpening();
  });

  return (
    <SectionList
      ref={listRef}
      sections={sections}
      keyExtractor={(game) => game.id}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.list}
      onRefresh={onRefresh}
      refreshing={refreshing}
      stickySectionHeadersEnabled={false}
      onScrollToIndexFailed={() => {
        // Rows far down are not measured yet; try again once more of the list has rendered.
        if (retries.current >= MAX_SCROLL_RETRIES) return;
        retries.current += 1;
        setTimeout(scrollToOpening, 100);
      }}
      ListHeaderComponent={
        <View style={styles.header}>
          {timeZone === null ? (
            <View
              accessible
              accessibilityRole="alert"
              style={[styles.banner, { backgroundColor: theme.surfaceContainerHighest }]}>
              <ThemedText type="smallBold">Times can&apos;t be shown</ThemedText>
              <ThemedText type="small" themeColor="onSurfaceVariant">
                {unusableTimeZoneMessage(leagueZone)}
              </ThemedText>
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <EmptyState
          title="No games for this team"
          body={`${names.get(picked ?? '') ?? 'This team'} has no games yet. Clear the team filter to see every game.`}
        />
      }
      renderSectionHeader={({ section }) => (
        <View accessible accessibilityRole="header" style={styles.sectionHeader}>
          {section.kind === 'live' ? (
            <View style={[styles.liveDot, { backgroundColor: theme.secondary }]} />
          ) : null}
          <ThemedText type="labelSm" themeColor={section.kind === 'live' ? 'secondary' : 'onSurfaceVariant'}>
            {section.title}
          </ThemedText>
        </View>
      )}
      renderItem={({ item, index, section }) => (
        <GameRow
          game={item}
          timeZone={timeZone}
          onPress={() => onOpen(item.id)}
          first={index === 0}
          last={index === section.data.length - 1}
          live={section.kind === 'live'}
        />
      )}
    />
  );
}

/**
 * The league's games of one season by local date (the league's time zone, never the device's),
 * with a team filter. The current season by default; league staff get a season picker (any live
 * season, archived ones included), as on the team roster, and everyone else sees the current
 * season. A league with no current season lists every season's games. League staff get "+",
 * which offers scheduling a game or starting an ad-hoc one (the new-game flow, scored straight
 * away).
 */
function GamesContent() {
  const router = useRouter();
  const league = useLeagueDetails();
  // Only league staff may create games or look at other seasons; everyone else just sees the list.
  const { canManageLeague, canScheduleGames, canStartAdHocGame, isViewerOnly } = usePermissions();
  const currentSeason = useCurrentSeason();
  const seasons = useSeasons();
  // Null: the current season.
  const [pickedSeasonId, setPickedSeasonId] = useState<string | null>(null);
  const currentSeasonId = currentSeason.data?.id ?? null;
  const seasonId = (canManageLeague ? pickedSeasonId : null) ?? currentSeasonId;
  // Wait for the current season, so the list never shows every season first.
  const games = useGames(seasonId, { enabled: currentSeason.isSuccess });
  const [menuOpen, setMenuOpen] = useState(false);
  const [teamId, setTeamId] = useState<string | null>(null);

  const seasonList = seasons.data ?? [];
  const teams = teamFilterOptions(games.data ?? []);
  const teamNames = new Map(teams.map((t) => [t.id, t.name]));
  const pickedTeam = teams.some((t) => t.id === teamId) ? teamId : null;
  const showSeason = canManageLeague && seasonList.length > 0;
  // A filter counts when set away from "all"; the current season is the season picker's default.
  const activeFilters = (pickedTeam ? 1 : 0) + (showSeason && seasonId !== currentSeasonId ? 1 : 0);
  const filters =
    showSeason || teams.length > 1 ? (
      <View style={styles.menu}>
        <FilterSheet activeCount={activeFilters}>
          {showSeason ? (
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
          ) : null}
          {teams.length > 1 ? (
            <ChipGroup
              label="Team"
              options={teams.map((t) => t.id)}
              value={pickedTeam}
              onChange={setTeamId}
              formatLabel={(id) => teamNames.get(id) ?? id}
            />
          ) : null}
        </FilterSheet>
      </View>
    ) : null;

  const go = (href: string) => {
    setMenuOpen(false);
    router.push(href as Href);
  };

  const menu =
    canStartAdHocGame && menuOpen ? (
      <View style={styles.menu}>
        {canScheduleGames ? (
          <PrimaryButton label="Schedule a game" onPress={() => go('/games/schedule-game')} />
        ) : null}
        <SecondaryButton label="Start an ad-hoc game" onPress={() => go('/new-game/teams')} />
        <SecondaryButton label="Close" onPress={() => setMenuOpen(false)} />
      </View>
    ) : null;

  let body;
  if (currentSeason.isError) {
    body = (
      <ListError message="Couldn't load the current season." onRetry={() => void currentSeason.refetch()} />
    );
  } else if (games.isPending || league.isPending) {
    body = <LoadingState />;
  } else if (games.isError || !games.data) {
    body = <ListError message="Couldn't load the games." onRetry={() => void games.refetch()} />;
  } else if (league.isError || !league.data) {
    body = <ListError message="Couldn't load the league's time zone." onRetry={() => void league.refetch()} />;
  } else if (games.data.length === 0 && seasonId !== currentSeasonId) {
    body = <EmptyState title="No games this season" body="Pick another season above to see its games." />;
  } else if (games.data.length === 0) {
    body = canStartAdHocGame ? (
      <EmptyState
        title={canScheduleGames ? 'Schedule your first game' : 'Start your first game'}
        body={
          canScheduleGames
            ? "Put the season's games on the schedule, or start an ad-hoc game and score it now."
            : 'Start an ad-hoc game and score it now.'
        }
        actionLabel="New game"
        onAction={() => setMenuOpen(true)}
      />
    ) : (
      <EmptyState title="No games yet" body="Games show up here once an owner sets them up." />
    );
  } else {
    body = (
      <GamesList
        // Keyed by season: switching season re-scrolls to that season's first upcoming section.
        key={seasonId ?? 'all'}
        games={games.data}
        leagueZone={league.data.timezone}
        teamId={teamId}
        refreshing={games.isRefetching}
        onRefresh={() => void games.refetch()}
        onOpen={(id) => router.push(`/game/${id}` as Href)}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen
        options={{
          headerRight: canStartAdHocGame
            ? () => <HeaderButton label="+" accessibilityLabel="New game" onPress={() => setMenuOpen((open) => !open)} />
            : isViewerOnly
              ? () => <ViewOnlyBadge />
              : () => null,
        }}
      />
      {filters}
      {menu}
      {body}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  list: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
  },
  menu: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  liveDot: { width: 8, height: 8, borderRadius: Radius.full },
  header: { gap: Spacing.md },
  banner: { borderRadius: Radius.default, padding: Spacing.md, gap: Spacing.xs },
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: Spacing.md,
    overflow: 'hidden',
  },
  when: { width: 52, gap: 2 },
  clock: { fontWeight: '700', fontSize: 16, lineHeight: 20, fontVariant: ['tabular-nums'] },
  matchup: { flex: 1, minWidth: 0, gap: 2 },
  teamLine: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
});

/** The games tab: its screen. */
export default function GamesScreen() {
  return (
    <GamesContent />
  );
}
