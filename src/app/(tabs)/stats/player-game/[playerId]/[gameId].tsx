import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { PitchChart } from '@/components/PitchChart';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Card, EmptyState, ListError, LoadingState, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { useGameTeams, usePlayerMap } from '@/lib/game-api';
import { buildPlayerGame, type InsightItem } from '@/lib/player-game';
import { usePlayerGame } from '@/lib/player-game-api';
import { useLeagueDetails } from '@/lib/league-api';
import { gameWhenLabel, isUsableTimeZone } from '@/lib/schedule';
import { fmtIp } from '@/lib/stat-format';
import { usePitchLocations } from '@/lib/stats-api';

export const PLAYER_GAME_ERROR = "Couldn't load this player's game.";
const UNKNOWN_PLAYER = 'Unknown player';

function ItemList({ title, items, empty }: { title: string; items: InsightItem[]; empty: string }) {
  return (
    <View style={styles.section}>
      <ThemedText type="subtitle" accessibilityRole="header">
        {title}
      </ThemedText>
      {items.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">{empty}</ThemedText>
      ) : (
        items.map((item) => (
          <Card key={item.key}>
            <View accessible accessibilityLabel={[item.when, item.text, ...item.tags].filter(Boolean).join(', ')}>
              {item.when ? (
                <ThemedText type="labelSm" themeColor="onSurfaceVariant">
                  {item.when}
                </ThemedText>
              ) : null}
              <ThemedText>{item.text}</ThemedText>
              {item.tags.length > 0 ? (
                <ThemedText type="small" themeColor="onSurfaceVariant">
                  {item.tags.join(' · ')}
                </ThemedText>
              ) : null}
            </View>
          </Card>
        ))
      )}
    </View>
  );
}

/** Where this pitcher's marked pitches in this game crossed the plate (D-148). */
function GamePitchChart({ playerId, gameId }: { playerId: string; gameId: string }) {
  const locations = usePitchLocations(playerId, { gameId });
  if (locations.isError) {
    return (
      <ListError
        message={friendlyLoadError(locations.error, PLAYER_GAME_ERROR)}
        onRetry={() => void locations.refetch()}
      />
    );
  }
  if (locations.isPending || !locations.data) return <LoadingState />;
  return <PitchChart pitches={locations.data} />;
}

/**
 * One player's game (D-147): their line, then each at-bat, each base-running move, each play in
 * the field and each batter faced, in game order. Opened from the game log on their stats page.
 */
export default function PlayerGameScreen() {
  const router = useRouter();
  const { playerId, gameId } = useLocalSearchParams<{ playerId: string; gameId: string }>();
  const data = usePlayerGame(gameId, playerId);
  const players = usePlayerMap(gameId);
  const teams = useGameTeams(gameId);
  const league = useLeagueDetails();

  const failed = [data, players, teams].find((q) => q.isError);
  const name = (id: string | null) => (id ? players.data?.get(id)?.name : undefined) ?? UNKNOWN_PLAYER;
  const playerName = players.data?.get(playerId)?.name ?? 'Player';

  let body;
  if (failed) {
    body = (
      <ListError
        message={friendlyLoadError(failed.error, PLAYER_GAME_ERROR)}
        onRetry={() => {
          void data.refetch();
          void players.refetch();
          void teams.refetch();
        }}
      />
    );
  } else if (!data.data || !players.data || !teams.data) {
    body = <LoadingState />;
  } else {
    const g = teams.data;
    const insights = buildPlayerGame({
      playerId,
      feed: data.data.feed,
      rbiByEvent: data.data.rbiByEvent,
      runnerMoves: data.data.runnerMoves,
      fieldingMoves: data.data.fieldingMoves,
      name,
    });
    const { batting, pitching } = data.data.line;
    const zone = league.data?.timezone ?? null;
    const when =
      g.scheduledAt && zone && isUsableTimeZone(zone) ? gameWhenLabel(g.scheduledAt, zone) : g.scheduledAt ? '' : 'Undated';
    const { po, a, e } = insights.fieldingTotals;
    const nothing =
      insights.atBats.length + insights.running.length + insights.fielding.length + insights.pitching.length === 0 &&
      !batting &&
      !pitching;

    body = (
      <>
        <ThemedText type="subtitle" accessibilityRole="header">
          {playerName}
        </ThemedText>
        <View style={styles.matchup}>
          <TeamBadge team={g.awayTeam} />
          <ThemedText type="small" numberOfLines={1} style={styles.flexShrink}>
            {g.awayName} at {g.homeName}
          </ThemedText>
          <TeamBadge team={g.homeTeam} />
        </View>
        {when ? (
          <ThemedText type="small" themeColor="onSurfaceVariant">
            {when}
          </ThemedText>
        ) : null}
        <SecondaryButton label="Box score" onPress={() => router.push(`/game/${gameId}/box-score` as Href)} />

        {nothing ? (
          <EmptyState title="Nothing recorded" body="This player has no plays in this game." />
        ) : (
          <>
            {batting || insights.runs > 0 ? (
              <Card>
                <ThemedText type="smallBold">Batting</ThemedText>
                <ThemedText>
                  {batting
                    ? `${batting.h} for ${batting.ab} · R ${insights.runs} · HR ${batting.hr} · RBI ${batting.rbi} · BB ${batting.bb} · K ${batting.k} · SB ${batting.sb}`
                    : `R ${insights.runs}`}
                </ThemedText>
              </Card>
            ) : null}
            {pitching ? (
              <Card>
                <ThemedText type="smallBold">Pitching</ThemedText>
                <ThemedText>
                  {`IP ${fmtIp(pitching.outsRecorded)} · H ${pitching.h} · R ${pitching.r} · ER ${pitching.er} · BB ${pitching.bb} · K ${pitching.k}`}
                </ThemedText>
                <ThemedText type="small" themeColor="onSurfaceVariant">
                  {`${pitching.pitches} pitches · ${pitching.bf} batters faced · WP ${pitching.wp} · BK ${pitching.bk}`}
                </ThemedText>
              </Card>
            ) : null}
            {po + a + e > 0 ? (
              <Card>
                <ThemedText type="smallBold">Fielding</ThemedText>
                <ThemedText>{`PO ${po} · A ${a} · E ${e}`}</ThemedText>
              </Card>
            ) : null}

            <ItemList title="At-bats" items={insights.atBats} empty="No at-bats." />
            <ItemList title="Base running" items={insights.running} empty="No base-running plays." />
            <ItemList title="In the field" items={insights.fielding} empty="No plays made in the field." />
            {insights.pitching.length > 0 ? (
              <ItemList title="Batters faced" items={insights.pitching} empty="" />
            ) : null}
            {pitching ? (
              <View style={styles.section}>
                <ThemedText type="subtitle" accessibilityRole="header">
                  Pitch locations
                </ThemedText>
                <GamePitchChart playerId={playerId} gameId={gameId} />
              </View>
            ) : null}
          </>
        )}
      </>
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen options={{ title: players.data ? playerName : 'Game' }} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.page}
        refreshControl={
          <RefreshControl refreshing={data.isRefetching} onRefresh={() => void data.refetch()} />
        }>
        {body}
      </ScrollView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  page: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center', padding: Spacing.md, gap: Spacing.md },
  section: { gap: Spacing.sm },
  matchup: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
});
