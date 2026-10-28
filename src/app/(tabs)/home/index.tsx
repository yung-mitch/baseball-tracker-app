import { Stack, useRouter, type Href } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { ViewOnlyBadge } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { EmptyState, ListError, LoadingState, MIN_TOUCH, PrimaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { STATUS_LABELS, useGames, useGameTotals } from '@/lib/games-api';
import { groupHomeGames, type HomeGame } from '@/lib/home';
import { useLeagueDetails } from '@/lib/league-api';
import { usePermissions } from '@/lib/permissions';
import { useCurrentSeason } from '@/lib/season';
import {
  fromUtcIso,
  isUsableTimeZone,
  localDateTitle,
  timeLabel,
  unusableTimeZoneMessage,
} from '@/lib/schedule';

/** One side of a game: badge, name, and its runs, or W or L for a forfeit. */
function Side({ team, name, value }: { team: HomeGame['game']['homeTeam']; name: string; value: string | null }) {
  return (
    <View style={styles.side}>
      <TeamBadge team={team} />
      <ThemedText type="small" style={styles.flexShrink} numberOfLines={1}>
        {name}
      </ThemedText>
      {value !== null ? <ThemedText type="smallBold">{value}</ThemedText> : null}
    </View>
  );
}

function whenText(scheduledAt: string | null, timeZone: string | null): string | null {
  if (!scheduledAt || !timeZone) return null;
  const { date, time } = fromUtcIso(scheduledAt, timeZone);
  return `${localDateTitle(date)} · ${timeLabel(time)}`;
}

function HomeRow({ item, timeZone, onPress }: { item: HomeGame; timeZone: string | null; onPress: () => void }) {
  const theme = useTheme();
  const { game, score, forfeit } = item;
  const status = STATUS_LABELS[game.status] ?? game.status;
  const detail = [status, whenText(game.scheduledAt, timeZone), game.venue].filter(Boolean).join(' · ');
  const awayValue = forfeit ? forfeit.away : score ? String(score.away) : null;
  const homeValue = forfeit ? forfeit.home : score ? String(score.home) : null;
  let result = `${game.awayName} at ${game.homeName}`;
  if (forfeit) result = `${game.awayName} ${forfeit.away}, ${game.homeName} ${forfeit.home}`;
  else if (score) result = `${game.awayName} ${score.away}, ${game.homeName} ${score.home}`;
  const live = game.status === 'in_progress';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${result}, ${detail}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: theme.backgroundElement }, pressed && styles.pressed]}>
      <Side team={game.awayTeam} name={game.awayName} value={awayValue} />
      <Side team={game.homeTeam} name={game.homeName} value={homeValue} />
      <ThemedText
        type="small"
        numberOfLines={2}
        style={live ? { color: theme.success } : undefined}
        themeColor={live ? undefined : 'textSecondary'}>
        {detail}
      </ThemedText>
    </Pressable>
  );
}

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
      <View accessible accessibilityRole="header">
        <ThemedText type="smallBold" themeColor="textSecondary">
          {title}
        </ThemedText>
      </View>
      {items.map((item) => (
        <HomeRow key={item.game.id} item={item} timeZone={timeZone} onPress={() => onOpen(item.game.id)} />
      ))}
    </View>
  );
}

/**
 * The first tab: what is on in the league now. "Live now" (in progress, then suspended), "Today",
 * "Coming up" (the next 7 days) and "Recent results" (the last 7 days), by the league's local days,
 * for the current season (every season when the league has no current one). When this device can't
 * use the league's zone it lists the same games without days or times, under a banner that says
 * why. League staff get a "Schedule a game" shortcut and a "Needs attention" section: past scheduled
 * games that never started, and postponed games dated today or earlier (D-71).
 */
export default function HomeScreen() {
  const router = useRouter();
  const theme = useTheme();
  const league = useLeagueDetails();
  const { canManageLeague, isViewerOnly } = usePermissions();
  const currentSeason = useCurrentSeason();
  const seasonId = currentSeason.data?.id ?? null;
  // Wait for the current season, so the lists never show every season first.
  const games = useGames(seasonId, { enabled: currentSeason.isSuccess });
  const totals = useGameTotals(seasonId, { enabled: currentSeason.isSuccess });

  const open = (id: string) => router.push(`/game/${id}` as Href);
  const refetch = () => {
    void games.refetch();
    void totals.refetch();
  };

  let body;
  if (currentSeason.isError) {
    body = (
      <ListError
        message={friendlyLoadError(currentSeason.error, "Couldn't load the current season.")}
        onRetry={() => void currentSeason.refetch()}
      />
    );
  } else if (games.isError || totals.isError) {
    body = (
      <ListError message={friendlyLoadError(games.error ?? totals.error, "Couldn't load the games.")} onRetry={refetch} />
    );
  } else if (league.isError) {
    body = <ListError message="Couldn't load the league's time zone." onRetry={() => void league.refetch()} />;
  } else if (games.isPending || totals.isPending || league.isPending || !games.data || !totals.data || !league.data) {
    body = <LoadingState />;
  } else {
    const zone = league.data.timezone;
    const timeZone = isUsableTimeZone(zone) ? zone : null;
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
            style={[styles.banner, { backgroundColor: theme.backgroundSelected }]}>
            <ThemedText type="smallBold">Times can&apos;t be shown</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {unusableTimeZoneMessage(zone)}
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

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen options={{ headerRight: isViewerOnly ? () => <ViewOnlyBadge /> : () => null }} />
      <ScrollView
        testID="home-scroll"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}
        style={styles.flex}
        refreshControl={
          <RefreshControl refreshing={games.isRefetching || totals.isRefetching} onRefresh={refetch} />
        }>
        {canManageLeague ? (
          <PrimaryButton label="Schedule a game" onPress={() => router.push('/games/schedule-game' as Href)} />
        ) : null}
        {body}
      </ScrollView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.three,
    gap: Spacing.three,
  },
  section: { gap: Spacing.two },
  banner: { borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.one },
  row: { minHeight: MIN_TOUCH, borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.two },
  pressed: { opacity: 0.6 },
  side: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, justifyContent: 'space-between' },
});
