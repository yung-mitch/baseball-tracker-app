import { Stack, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, SectionList, StyleSheet, View } from 'react-native';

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
import {
  filterGamesByTeam,
  fromUtcIso,
  groupGamesByLocalDate,
  isUsableTimeZone,
  teamFilterOptions,
  timeLabel,
  UNSCHEDULED_TITLE,
  unusableTimeZoneMessage,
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

function GameRow({ game, timeZone, onPress }: { game: GameListItem; timeZone: string; onPress: () => void }) {
  const theme = useTheme();
  const status = STATUS_LABELS[game.status] ?? game.status;
  const time = game.scheduledAt ? timeLabel(fromUtcIso(game.scheduledAt, timeZone).time) : null;
  const detail = [time, game.venue].filter(Boolean).join(' · ');
  const label = [`${game.awayName} at ${game.homeName}`, status, time ?? UNSCHEDULED_TITLE, game.venue]
    .filter(Boolean)
    .join(', ');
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

/**
 * The league's games by local date (the league's time zone, never the device's), with a team
 * filter. League staff get "+", which offers scheduling a game or starting an ad-hoc one (the
 * new-game flow, scored straight away).
 */
export default function GamesScreen() {
  const router = useRouter();
  const games = useGames();
  const league = useLeagueDetails();
  // Only league staff may create games; everyone else just sees the list.
  const { canManageLeague } = usePermissions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [teamId, setTeamId] = useState<string | null>(null);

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
  if (games.isPending || league.isPending) {
    body = <LoadingState />;
  } else if (games.isError || !games.data) {
    body = <ListError message="Couldn't load the games." onRetry={() => void games.refetch()} />;
  } else if (league.isError || !league.data) {
    body = <ListError message="Couldn't load the league's time zone." onRetry={() => void league.refetch()} />;
  } else if (!isUsableTimeZone(league.data.timezone)) {
    body = <EmptyState title="Times can't be shown" body={unusableTimeZoneMessage(league.data.timezone)} />;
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
    const timeZone = league.data.timezone;
    const teams = teamFilterOptions(games.data);
    const picked = teams.some((t) => t.id === teamId) ? teamId : null;
    const sections = groupGamesByLocalDate(filterGamesByTeam(games.data, picked), timeZone).map((s) => ({
      ...s,
      data: s.games,
    }));
    const names = new Map(teams.map((t) => [t.id, t.name]));
    body = (
      <SectionList
        sections={sections}
        keyExtractor={(game) => game.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        onRefresh={() => void games.refetch()}
        refreshing={games.isRefetching}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          teams.length > 1 ? (
            <ChipGroup
              label="Team"
              options={teams.map((t) => t.id)}
              value={picked}
              onChange={setTeamId}
              formatLabel={(id) => names.get(id) ?? id}
            />
          ) : null
        }
        ListEmptyComponent={
          <EmptyState
            title="No games for this team"
            body={`${names.get(picked ?? '') ?? 'This team'} has no games yet. Tap the team again to see every game.`}
          />
        }
        renderSectionHeader={({ section }) => (
          <View accessible accessibilityRole="header" style={styles.sectionHeader}>
            <ThemedText type="smallBold" themeColor="textSecondary">
              {section.title}
            </ThemedText>
          </View>
        )}
        renderItem={({ item }) => (
          <GameRow game={item} timeZone={timeZone} onPress={() => router.push(`/game/${item.id}` as Href)} />
        )}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen
        options={{
          headerRight: canManageLeague
            ? () => <HeaderButton label="+" accessibilityLabel="New game" onPress={() => setMenuOpen((open) => !open)} />
            : () => null,
        }}
      />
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
