import { Stack, useRouter, type Href } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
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
import { buildTeamHome, groupHomeGames, type HomeGame } from '@/lib/home';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { usePermissions } from '@/lib/permissions';
import { useCurrentSeason } from '@/lib/season';
import { resolveMyTeamId } from '@/lib/memberships';
import { useTeams } from '@/lib/roster-api';
import { isUsableTimeZone, unusableTimeZoneMessage } from '@/lib/schedule';
import { useSeasonBatting, useSeasonPitching, useStandings } from '@/lib/stats-api';
import { loadTeamPick, saveTeamPick } from '@/lib/team-pick';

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
 * The first tab. Anyone with a team in the active league sees "My team" first (D-72): the team's
 * record, live or next game, upcoming games, results and leaders; with two or more teams a chip row
 * picks one, and the pick is remembered on this device. League staff, and anyone with no team, also
 * get what is on in the league: "Live now" (in progress, then suspended), "Today", "Coming up" (the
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
  const { activeLeague } = useLeague();
  const { canManageLeague, isViewerOnly, myTeamId } = usePermissions();
  const currentSeason = useCurrentSeason();
  const seasonId = currentSeason.data?.id ?? null;
  const leagueId = activeLeague?.id ?? null;
  // The user's own team: their default team ("My team" in Settings) when it is a live team.
  const leagueTeams = useTeams().data;
  const mine = leagueTeams ? resolveMyTeamId(myTeamId, leagueTeams) : null;
  const teams = leagueTeams && mine ? leagueTeams.filter((t) => t.id === mine) : [];
  const hasTeam = teams.length > 0;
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

  // The team remembered on this device, used only while the user still has it in this league.
  const [stored, setStored] = useState<{ leagueId: string; teamId: string | null } | null>(null);
  useEffect(() => {
    if (leagueId === null) return;
    let live = true;
    void loadTeamPick(leagueId).then((teamId) => {
      // A tap on a chip before this resolves wins over the stored pick.
      if (live) setStored((prev) => (prev && prev.leagueId === leagueId ? prev : { leagueId, teamId }));
    });
    return () => {
      live = false;
    };
  }, [leagueId]);
  const storedId = stored && stored.leagueId === leagueId ? stored.teamId : null;
  const selected = teams.find((t) => t.id === storedId) ?? teams[0] ?? null;
  const pickTeam = (teamId: string) => {
    if (leagueId === null) return;
    setStored({ leagueId, teamId });
    void saveTeamPick(leagueId, teamId);
  };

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

  let body: ReactNode;
  if (sharedError) {
    body = <ListError message={sharedError.message} onRetry={sharedError.onRetry} />;
  } else if (sharedLoading) {
    body = <LoadingState />;
  } else {
    const groups = groupHomeGames(games.data, totals.data, new Date(), timeZone);
    // Only league staff can act on a game stuck in the past, so only they see it (D-71).
    const attention = canManageLeague ? groups.attention : [];
    const empty =
      groups.live.length + groups.today.length + groups.upcoming.length + groups.recent.length + attention.length === 0;
    body = (
      <>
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
        ) : (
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
  if (selected) {
    let state: TeamHomeState;
    if (sharedError) {
      // The league sections below show the same error when they are on screen.
      state = { kind: 'error', ...sharedError };
    } else if (standings.isError || batting.isError || pitching.isError) {
      state = {
        kind: 'error',
        message: friendlyLoadError(
          standings.error ?? batting.error ?? pitching.error,
          "Couldn't load your team's numbers."
        ),
        onRetry: refetch,
      };
    } else if (sharedLoading || (!noSeason && (!standings.data || !batting.data || !pitching.data))) {
      state = { kind: 'loading' };
    } else {
      state = {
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
    // How the team looks comes from any game it plays in.
    const played = games.data?.find((g) => g.homeTeamId === selected.id || g.awayTeamId === selected.id);
    const look = played ? (played.homeTeamId === selected.id ? played.homeTeam : played.awayTeam) : null;
    const hideDuplicate = sharedError !== null && showLeague;
    teamSection = hideDuplicate ? null : (
      <TeamHomeSection
        teams={teams}
        selectedId={selected.id}
        onSelect={pickTeam}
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

/** The home tab: its screen, or the empty-organization state when no league is active. */
export default function HomeScreen() {
  return (
    <HomeContent />
  );
}
