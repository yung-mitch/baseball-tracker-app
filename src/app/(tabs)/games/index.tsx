import { Stack, useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';

import { FilterSheet } from '@/components/FilterSheet';
import { GameRow } from '@/components/GameRow';
import { ViewOnlyBadge } from '@/components/role-ui';
import { SeasonCalendar } from '@/components/SeasonCalendar';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  Chip,
  ChipGroup,
  EmptyState,
  HeaderButton,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
} from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useGames, type GameListItem } from '@/lib/games-api';
import { useLeagueDetails } from '@/lib/league-api';
import { resolveMyTeamId } from '@/lib/memberships';
import { usePermissions } from '@/lib/permissions';
import { useTeams } from '@/lib/roster-api';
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
  unusableTimeZoneMessage,
  type GameSection,
} from '@/lib/schedule';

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
 * away). A List / Calendar switch shows the same games as a list or on a month grid
 * (`SeasonCalendar`), with the same season and team filters. The team filter starts on the
 * member's own team when they have one ("My team" in Settings; D-111).
 */
function GamesContent() {
  const router = useRouter();
  const theme = useTheme();
  const league = useLeagueDetails();
  // Only league staff may create games or look at other seasons; everyone else just sees the list.
  const permissions = usePermissions();
  const { canManageLeague, canScheduleGames, canStartAdHocGame, isViewerOnly } = permissions;
  const currentSeason = useCurrentSeason();
  const seasons = useSeasons();
  // Null: the current season.
  const [pickedSeasonId, setPickedSeasonId] = useState<string | null>(null);
  const currentSeasonId = currentSeason.data?.id ?? null;
  const seasonId = (canManageLeague ? pickedSeasonId : null) ?? currentSeasonId;
  // Wait for the current season, so the list never shows every season first.
  const games = useGames(seasonId, { enabled: currentSeason.isSuccess });
  const [menuOpen, setMenuOpen] = useState(false);
  // Undefined until the user picks: then the member's own team (D-111). Null: every team.
  const [pickedTeamId, setPickedTeamId] = useState<string | null | undefined>(undefined);
  const [view, setView] = useState<'list' | 'calendar'>('list');
  const leagueTeams = useTeams().data;
  const myTeamId = leagueTeams ? resolveMyTeamId(permissions.myTeamId, leagueTeams) : null;
  const teamId = pickedTeamId === undefined ? myTeamId : pickedTeamId;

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
              onChange={setPickedTeamId}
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
  } else if (view === 'calendar') {
    const zone = league.data.timezone;
    body = isUsableTimeZone(zone) ? (
      <SeasonCalendar
        // Keyed by season: switching season reopens on that season's month.
        key={seasonId ?? 'all'}
        games={filterGamesByTeam(games.data, pickedTeam)}
        timeZone={zone}
        onOpen={(id) => router.push(`/game/${id}` as Href)}
      />
    ) : (
      <EmptyState title="Times can't be shown" body={unusableTimeZoneMessage(zone)} />
    );
  } else {
    body = (
      <GamesList
        // Keyed by season: switching season re-scrolls to that season's first upcoming section.
        key={seasonId ?? 'all'}
        games={games.data}
        leagueZone={league.data.timezone}
        teamId={pickedTeam}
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
      <View style={[styles.menu, styles.views]}>
        <Chip text="List" selected={view === 'list'} accessibilityRole="radio" onPress={() => setView('list')} theme={theme} />
        <Chip
          text="Calendar"
          selected={view === 'calendar'}
          accessibilityRole="radio"
          onPress={() => setView('calendar')}
          theme={theme}
        />
      </View>
      {filters}
      {menu}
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
  views: { flexDirection: 'row', gap: Spacing.sm },
});

/** The games tab: its screen. */
export default function GamesScreen() {
  return (
    <GamesContent />
  );
}
