import { Stack, useRouter, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { ViewOnlyBadge } from '@/components/role-ui';
import { HomeRow, HomeSectionHeader, TeamHomeSection, type TeamHomeState } from '@/components/TeamHomeSection';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { EmptyState, ListError, LoadingState, PrimaryButton } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { useGames, useGameTotals } from '@/lib/games-api';
import { buildTeamHome, groupHomeGames, teamHomeGameIds, type HomeGame } from '@/lib/home';
import { useLeagueDetails } from '@/lib/league-api';
import { usePermissions } from '@/lib/permissions';
import { useCurrentSeason } from '@/lib/season';
import { resolveMyTeamId } from '@/lib/memberships';
import { useTeams } from '@/lib/roster-api';
import { isUsableTimeZone, unusableTimeZoneMessage } from '@/lib/schedule';
import { useSeasonBatting, useSeasonPitching, useStandings } from '@/lib/stats-api';

function Section({
  title,
  items,
  timeZone,
  onOpen,
}: {
  title: string;
  items: HomeGame[];
  timeZone: string | null;
  onOpen: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <View style={styles.section}>
      <HomeSectionHeader title={title} live={title === 'Live now'} />
      {items.map((item) => (
        <HomeRow key={item.game.id} item={item} timeZone={timeZone} onPress={() => onOpen(item.game.id)} />
      ))}
    </View>
  );
}

/**
 * The first tab. A member with a default team ("My team" in Settings; D-72, D-100) sees it first: the
 * team's record, live or next game, upcoming games, results and leaders (no chip row; one team).
 * Owners, and anyone with no default team, also get what is on in the league: "Live now" (in progress, then suspended), "Today", "Coming up" (the
 * next 7 days) and "Recent results" (the last 7 days), by the league's local days, for the current
 * season (every season when the league has no current one). When this device can't use the league's
 * zone it lists the same games without days or times, under a banner that says why. League staff get
 * a "Schedule a game" shortcut and a "Needs attention" section: past scheduled games that never
 * started, and postponed games dated today or earlier (D-71).
 */
function HomeContent() {
  const router = useRouter();
  const theme = useTheme();
  const league = useLeagueDetails();
  const { canManageLeague, isViewerOnly, myTeamId } = usePermissions();
  const currentSeason = useCurrentSeason();
  const seasonId = currentSeason.data?.id ?? null;
  // The user's own team: their default team ("My team" in Settings) when it is a live team.
  const leagueTeams = useTeams().data;
  const mine = leagueTeams ? resolveMyTeamId(myTeamId, leagueTeams) : null;
  const selected = leagueTeams?.find((t) => t.id === mine) ?? null;
  const hasTeam = selected !== null;
  // Wait for the current season, so the lists never show every season first.
  const games = useGames(seasonId, { enabled: currentSeason.isSuccess });
  const totals = useGameTotals(seasonId, { enabled: currentSeason.isSuccess });
  // The team's numbers are only fetched for someone with a team.
  const teamSeasonId = hasTeam ? seasonId : null;
  // A league with no current season has no season numbers; its team shows with no record.
  const noSeason = currentSeason.isSuccess && seasonId === null;
  const standings = useStandings(teamSeasonId);
  const batting = useSeasonBatting(teamSeasonId);
  const pitching = useSeasonPitching(teamSeasonId);

  // League staff and people with no team also see the league's sections.
  const showLeague = canManageLeague || !hasTeam;

  const open = (id: string) => router.push(`/game/${id}` as Href);
  const refetch = () => {
    void games.refetch();
    void totals.refetch();
    if (hasTeam) {
      void standings.refetch();
      void batting.refetch();
      void pitching.refetch();
    }
  };

  // What the games, totals, season and zone say, for both halves of the screen.
  let sharedError: { message: string; onRetry: () => void } | null = null;
  if (currentSeason.isError) {
    sharedError = {
      message: friendlyLoadError(currentSeason.error, "Couldn't load the current season."),
      onRetry: () => void currentSeason.refetch(),
    };
  } else if (games.isError || totals.isError) {
    sharedError = { message: friendlyLoadError(games.error ?? totals.error, "Couldn't load the games."), onRetry: refetch };
  } else if (league.isError) {
    sharedError = { message: "Couldn't load the league's time zone.", onRetry: () => void league.refetch() };
  }
  const sharedLoading =
    games.isPending || totals.isPending || league.isPending || !games.data || !totals.data || !league.data;
  const zone = league.data?.timezone ?? null;
  const timeZone = zone !== null && isUsableTimeZone(zone) ? zone : null;

  // The team's own games, built once: the team section shows them, and the league sections below
  // leave them out so no game is listed twice (D-144).
  let teamState: TeamHomeState | null = null;
  if (selected) {
    if (sharedError) {
      // The league sections below show the same error when they are on screen.
      teamState = { kind: 'error', ...sharedError };
    } else if (standings.isError || batting.isError || pitching.isError) {
      teamState = {
        kind: 'error',
        message: friendlyLoadError(
          standings.error ?? batting.error ?? pitching.error,
          "Couldn't load your team's numbers."
        ),
        onRetry: refetch,
      };
    } else if (sharedLoading || (!noSeason && (!standings.data || !batting.data || !pitching.data))) {
      teamState = { kind: 'loading' };
    } else {
      teamState = {
        kind: 'ready',
        home: buildTeamHome({
          teamId: selected.id,
          // No current season: no games of this team's season (the league sections list every season).
          games: noSeason ? [] : games.data,
          totals: noSeason ? [] : totals.data,
          standings: standings.data ?? [],
          batting: batting.data ?? [],
          pitching: pitching.data ?? [],
          now: new Date(),
          timeZone,
        }),
      };
    }
  }
  const shownAbove = new Set(teamState?.kind === 'ready' ? teamHomeGameIds(teamState.home) : []);
  const notAbove = (items: HomeGame[]) => items.filter((item) => !shownAbove.has(item.game.id));

  let body: ReactNode;
  if (sharedError) {
    body = <ListError message={sharedError.message} onRetry={sharedError.onRetry} />;
  } else if (sharedLoading) {
    body = <LoadingState />;
  } else {
    const all = groupHomeGames(games.data, totals.data, new Date(), timeZone);
    const groups = {
      live: notAbove(all.live),
      today: notAbove(all.today),
      upcoming: notAbove(all.upcoming),
      recent: notAbove(all.recent),
    };
    // Only owners can act on a game stuck in the past, so only they see it (D-71).
    const attention = canManageLeague ? all.attention : [];
    const listed =
      groups.live.length + groups.today.length + groups.upcoming.length + groups.recent.length + attention.length;
    // "No games this week" only when the team section above has none either.
    const empty = listed === 0 && shownAbove.size === 0;
    body = (
      <>
        {canManageLeague && leagueTeams && leagueTeams.length === 0 ? (
          // A brand-new league: the first thing an owner needs is a team (D-139).
          <EmptyState
            title="No teams yet"
            body="Create your first team, then add its players."
            actionLabel="Create a team"
            onAction={() => router.push('/rosters/new-team' as Href)}
          />
        ) : null}
        {timeZone === null ? (
          <View
            accessible
            accessibilityRole="alert"
            style={[styles.banner, { backgroundColor: theme.surfaceContainerHigh, borderColor: theme.chalkLine }]}>
            <ThemedText type="smallBold">Times can&apos;t be shown</ThemedText>
            <ThemedText type="small" themeColor="onSurfaceVariant">
              {unusableTimeZoneMessage(zone ?? '')}
            </ThemedText>
          </View>
        ) : null}
        {empty ? (
          <EmptyState title="No games this week" body="Live games, today's games and recent results show up here." />
        ) : listed === 0 ? null : (
          <>
            <Section title="Live now" items={groups.live} timeZone={timeZone} onOpen={open} />
            <Section title="Today" items={groups.today} timeZone={timeZone} onOpen={open} />
            <Section title="Needs attention" items={attention} timeZone={timeZone} onOpen={open} />
            <Section title="Coming up" items={groups.upcoming} timeZone={timeZone} onOpen={open} />
            <Section title="Recent results" items={groups.recent} timeZone={timeZone} onOpen={open} />
          </>
        )}
      </>
    );
  }

  let teamSection: ReactNode = null;
  if (selected && teamState) {
    const state = teamState;
    // How the team looks comes from any game it plays in.
    const played = games.data?.find((g) => g.homeTeamId === selected.id || g.awayTeamId === selected.id);
    const look = played ? (played.homeTeamId === selected.id ? played.homeTeam : played.awayTeam) : null;
    const hideDuplicate = sharedError !== null && showLeague;
    teamSection = hideDuplicate ? null : (
      <TeamHomeSection
        team={{ ...look, name: selected.name }}
        state={state}
        timeZone={timeZone}
        onOpenGame={open}
        onOpenTeam={() => router.push(`/stats/team/${selected.id}` as Href)}
        onOpenPlayer={(id) => router.push(`/stats/player/${id}` as Href)}
        onOpenPitchers={() => router.push(`/stats/pitchers?teamId=${selected.id}` as Href)}
      />
    );
  }

  const refreshing =
    games.isRefetching ||
    totals.isRefetching ||
    (hasTeam && (standings.isRefetching || batting.isRefetching || pitching.isRefetching));

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen options={{ headerRight: isViewerOnly ? () => <ViewOnlyBadge /> : () => null }} />
      <ScrollView
        testID="home-scroll"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}
        style={styles.flex}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refetch} />}>
        {canManageLeague ? (
          <PrimaryButton label="Schedule a game" onPress={() => router.push('/games/schedule-game' as Href)} />
        ) : null}
        {teamSection}
        {showLeague ? body : null}
      </ScrollView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: Spacing.md,
  },
  section: { gap: Spacing.sm },
  banner: { borderRadius: Radius.default, borderWidth: 1, padding: Spacing.md, gap: Spacing.xs },
});

/** The home tab: its screen. */
export default function HomeScreen() {
  return (
    <HomeContent />
  );
}
