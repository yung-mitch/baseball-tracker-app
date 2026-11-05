import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BoxScoreSections } from '@/components/BoxScoreSections';
import { Scoreboard } from '@/components/Scoreboard';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import {
  BottomBar,
  Card,
  ListError,
  LoadingState,
  PrimaryButton,
  SectionLabel,
  StatusPill,
} from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { useBoxScore, useGameState, useGameTeams, type GameTeams } from '@/lib/game-api';
import type { GameState } from '@/lib/game-state';
import { STATUS_LABELS, useGames, type GameListItem } from '@/lib/games-api';
import { useLeagueDetails } from '@/lib/league-api';
import { LOAD_GAME_ERROR } from '@/lib/scoring-errors';
import { nextGameFor, recordLabel, summaryLine } from '@/lib/results';
import { gameWhenLabel, isUsableTimeZone } from '@/lib/schedule';
import { useStandings } from '@/lib/stats-api';

/**
 * Where the scorer lands when a game ends (spec 2): the final score, each team's record and next
 * game, and the box score. "Home" replaces the stack so Back never returns into the finished game;
 * that path (`?ended=1`) hides Back and the swipe. Opened from the overview's "Results" link for a
 * finished game it keeps the normal Back to the overview.
 */
export default function ResultsScreen() {
  const { id, ended } = useLocalSearchParams<{ id: string; ended?: string }>();
  const router = useRouter();
  const state = useGameState(id);
  const teams = useGameTeams(id);

  let body;
  if (state.isPending || teams.isPending) {
    body = <LoadingState />;
  } else if (!state.data || !teams.data) {
    const message = friendlyLoadError([state, teams].find((q) => q.isError)?.error, LOAD_GAME_ERROR);
    body = (
      <ListError
        message={message}
        onRetry={() => [state, teams].forEach((q) => q.isError && void q.refetch())}
      />
    );
  } else {
    body = <Results gameId={id} state={state.data} teams={teams.data} />;
  }

  return (
    <ThemedView style={styles.flex}>
      {ended === '1' ? (
        <Stack.Screen options={{ headerBackVisible: false, headerLeft: () => null, gestureEnabled: false }} />
      ) : null}
      {body}
      <BottomBar>
        <View style={styles.flex}>
          <PrimaryButton label="Home" large onPress={() => router.replace('/home' as Href)} />
        </View>
      </BottomBar>
    </ThemedView>
  );
}

function Results({ gameId, state, teams }: { gameId: string; state: GameState; teams: GameTeams }) {
  const box = useBoxScore(gameId);
  const standings = useStandings(teams.seasonId);
  const games = useGames(teams.seasonId);
  const league = useLeagueDetails();
  const zone = league.data?.timezone ?? null;
  const timeZone = zone !== null && isUsableTimeZone(zone) ? zone : null;

  const thisGame = games.data?.find((g) => g.id === gameId);
  const after = teams.scheduledAt ?? thisGame?.createdAt ?? new Date().toISOString();
  const note = summaryLine(state.end_reason);

  const rows = [
    { id: teams.awayTeamId, name: teams.awayName },
    { id: teams.homeTeamId, name: teams.homeName },
  ];

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      <View accessibilityRole="header" style={styles.statusRow}>
        <StatusPill label={STATUS_LABELS[state.status] ?? state.status} tone="pine" />
      </View>
      <Scoreboard linescore={state.linescore} state={state} away={teams.awayTeam} home={teams.homeTeam} />
      {note ? (
        <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.centered}>
          {note}
        </ThemedText>
      ) : null}

      {rows.map((team) => {
        const next = games.data ? nextGameFor(games.data, team.id, after) : null;
        return (
          <Card key={team.id} style={styles.teamCard}>
            <View style={styles.teamLine}>
              <ThemedText type="smallBold" style={styles.flex} numberOfLines={1}>
                {team.name}
              </ThemedText>
              <ThemedText type="small" themeColor="onSurfaceVariant" accessibilityLabel={`${team.name} record`}>
                {standings.data ? recordLabel(standings.data.find((r) => r.teamId === team.id)) : standings.isError ? '–' : '…'}
              </ThemedText>
            </View>
            <ThemedText type="small" themeColor="onSurfaceVariant">
              {games.isError
                ? "Couldn't load the next game"
                : games.isPending
                  ? 'Loading next game…'
                  : nextGameText(next, team.id, timeZone)}
            </ThemedText>
          </Card>
        );
      })}

      <SectionLabel accessibilityRole="header">Box score</SectionLabel>
      {box.isPending ? (
        <LoadingState />
      ) : box.isError || !box.data ? (
        <ListError
          message={friendlyLoadError(box.error, "Couldn't load the box score. Check your connection and try again.")}
          onRetry={() => box.refetch()}
        />
      ) : (
        <BoxScoreSections box={box.data} />
      )}
    </ScrollView>
  );
}

/** "Next: Mon, Jun 8 · 6:00 PM · vs Bears · Memorial Field", or "No game scheduled". */
function nextGameText(next: GameListItem | null, teamId: string, timeZone: string | null): string {
  if (!next) return 'No game scheduled';
  const home = next.homeTeamId === teamId;
  const when = timeZone !== null ? gameWhenLabel(next.scheduledAt, timeZone) : 'Scheduled';
  const parts = [when, `${home ? 'vs' : 'at'} ${home ? next.awayName : next.homeName}`];
  if (next.venue) parts.push(next.venue);
  return `Next: ${parts.join(' · ')}`;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: Spacing.lg,
  },
  statusRow: { alignItems: 'center' },
  centered: { textAlign: 'center' },
  teamCard: { paddingHorizontal: Spacing.md, paddingVertical: 12, gap: Spacing.xs },
  teamLine: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.sm },
});
