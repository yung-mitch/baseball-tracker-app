import { WithActiveLeague } from '@/components/EmptyOrganization';
import { Stack, useRouter, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, SectionList, StyleSheet, View } from 'react-native';

import { ViewOnlyBadge } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  ChipGroup,
  EmptyState,
  HeaderButton,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
} from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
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

/** The status as a small pill: a live game in the success colour, every other status muted. */
function StatusChip({ status }: { status: string }) {
  const theme = useTheme();
  const live = status === 'in_progress';
  return (
    <View style={[styles.chip, { backgroundColor: theme.backgroundSelected }]}>
      <ThemedText
        type="smallBold"
        style={live ? { color: theme.success } : undefined}
        themeColor={live ? undefined : 'textSecondary'}>
        {STATUS_LABELS[status] ?? status}
      </ThemedText>
    </View>
  );
}

/** One game. With `timeZone` null (this device can't use the league's zone) it shows no time. */
function GameRow({ game, timeZone, onPress }: { game: GameListItem; timeZone: string | null; onPress: () => void }) {
  const theme = useTheme();
  const status = STATUS_LABELS[game.status] ?? game.status;
  const time = game.scheduledAt && timeZone ? timeLabel(fromUtcIso(game.scheduledAt, timeZone).time) : null;
  const detail = [time, game.venue].filter(Boolean).join(' · ');
  const when = time ?? (game.scheduledAt ? null : UNSCHEDULED_TITLE);
  const label = [`${game.awayName} at ${game.homeName}`, status, when, game.venue].filter(Boolean).join(', ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: theme.backgroundElement }, pressed && styles.pressed]}>
      <View style={styles.matchup}>
        <TeamBadge team={game.awayTeam} />
        <ThemedText type="default" style={styles.teams} numberOfLines={1}>
          {game.awayName} at {game.homeName}
        </ThemedText>
        <TeamBadge team={game.homeTeam} />
      </View>
      <View style={styles.detail}>
        <StatusChip status={game.status} />
        {detail ? (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1} style={styles.flexShrink}>
            {detail}
          </ThemedText>
        ) : null}
      </View>
    </Pressable>
  );
}

type Section = GameSection & { data: GameListItem[] };

/** How many times a scroll to the opening section is retried while the rows are still being measured. */
const MAX_SCROLL_RETRIES = 3;

/**
 * The games in sections (`scheduleSections`: "Live now" first, then by local date), with the team
 * filter. It opens once at the first section dated today or later (`firstUpcomingSectionIndex`),
 * unless a game is live. When this device can't use the league's zone it still lists every game,
 * without times, under a banner that says why.
 */
function GamesList({
  games,
  leagueZone,
  teamId,
  onPickTeam,
  refreshing,
  onRefresh,
  onOpen,
}: {
  games: GameListItem[];
  leagueZone: string;
  teamId: string | null;
  onPickTeam: (teamId: string | null) => void;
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
              style={[styles.banner, { backgroundColor: theme.backgroundSelected }]}>
              <ThemedText type="smallBold">Times can&apos;t be shown</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {unusableTimeZoneMessage(leagueZone)}
              </ThemedText>
            </View>
          ) : null}
          {teams.length > 1 ? (
            <ChipGroup
              label="Team"
              options={teams.map((t) => t.id)}
              value={picked}
              onChange={onPickTeam}
              formatLabel={(id) => names.get(id) ?? id}
            />
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <EmptyState
          title="No games for this team"
          body={`${names.get(picked ?? '') ?? 'This team'} has no games yet. Tap the team again to see every game.`}
        />
      }
      renderSectionHeader={({ section }) => (
        <View accessible accessibilityRole="header" style={styles.sectionHeader}>
          <ThemedText
            type="smallBold"
            style={section.kind === 'live' ? { color: theme.success } : undefined}
            themeColor={section.kind === 'live' ? undefined : 'textSecondary'}>
            {section.title}
          </ThemedText>
        </View>
      )}
      renderItem={({ item }) => <GameRow game={item} timeZone={timeZone} onPress={() => onOpen(item.id)} />}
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
  const { canManageLeague, isViewerOnly } = usePermissions();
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
  const seasonPicker =
    canManageLeague && seasonList.length > 0 ? (
      <View style={styles.menu}>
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

  const go = (href: string) => {
    setMenuOpen(false);
    router.push(href as Href);
  };

  const menu =
    canManageLeague && menuOpen ? (
      <View style={styles.menu}>
        <PrimaryButton label="Schedule a game" onPress={() => go('/games/schedule-game')} />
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
    body = canManageLeague ? (
      <EmptyState
        title="Schedule your first game"
        body="Put the season's games on the schedule, or start an ad-hoc game and score it now."
        actionLabel="New game"
        onAction={() => setMenuOpen(true)}
      />
    ) : (
      <EmptyState title="No games yet" body="Games show up here once league staff set them up." />
    );
  } else {
    body = (
      <GamesList
        // Keyed by season: switching season re-scrolls to that season's first upcoming section.
        key={seasonId ?? 'all'}
        games={games.data}
        leagueZone={league.data.timezone}
        teamId={teamId}
        onPickTeam={setTeamId}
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
          headerRight: canManageLeague
            ? () => <HeaderButton label="+" accessibilityLabel="New game" onPress={() => setMenuOpen((open) => !open)} />
            : isViewerOnly
              ? () => <ViewOnlyBadge />
              : () => null,
        }}
      />
      {seasonPicker}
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
    padding: Spacing.three,
    gap: Spacing.two,
  },
  menu: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.three,
    gap: Spacing.two,
  },
  sectionHeader: { paddingTop: Spacing.three, paddingBottom: Spacing.one },
  header: { gap: Spacing.two },
  banner: { borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.one },
  row: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.two,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  pressed: { opacity: 0.6 },
  matchup: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  teams: { fontWeight: '600', flexShrink: 1 },
  detail: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  chip: { borderRadius: Spacing.one, paddingHorizontal: Spacing.two, paddingVertical: 2 },
});

/** The games tab: its screen, or the empty-organization state when no league is active. */
export default function GamesScreen() {
  return (
    <WithActiveLeague>
      <GamesContent />
    </WithActiveLeague>
  );
}
