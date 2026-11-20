import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { Field } from '@/components/Field';
import { AtBatPitchChart, PitchChart } from '@/components/PitchChart';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Card, EmptyState, ListError, LoadingState, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { useGameTeams, usePlayerMap } from '@/lib/game-api';
import { buildPlayerGame, type AtBatDetail, type InsightItem } from '@/lib/player-game';
import { usePlayerGame } from '@/lib/player-game-api';
import { useLeagueDetails } from '@/lib/league-api';
import { gameWhenLabel, isUsableTimeZone } from '@/lib/schedule';
import { fmtIp } from '@/lib/stat-format';
import { usePitchLocations } from '@/lib/stats-api';

export const PLAYER_GAME_ERROR = "Couldn't load this player's game.";
const UNKNOWN_PLAYER = 'Unknown player';

const TRAJECTORY_WORDS: Record<string, string> = {
  ground: 'Ground ball',
  line: 'Line drive',
  fly: 'Fly ball',
  popup: 'Pop up',
  bunt: 'Bunt',
};

function ItemText({ item }: { item: InsightItem }) {
  return (
    <>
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
    </>
  );
}

/**
 * An at-bat that has marked pitches or a hit location opens (D-154) to its pitches over the zone,
 * numbered as thrown, and, when put in play, where the ball went.
 */
function AtBatCard({ item, detail }: { item: InsightItem; detail: AtBatDetail }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const label = [item.when, item.text, ...item.tags].filter(Boolean).join(', ');
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={open ? 'Hides the pitches and where the ball went' : 'Shows the pitches and where the ball went'}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.atBatHead}>
        <View style={styles.flex}>
          <ItemText item={item} />
        </View>
        <MaterialIcons name={open ? 'expand-less' : 'expand-more'} size={24} color={theme.onSurfaceVariant} aria-hidden />
      </Pressable>
      {open ? (
        <View style={styles.atBatCharts}>
          {detail.pitches.length > 0 ? (
            <View style={styles.atBatChart}>
              <ThemedText type="labelSm" themeColor="onSurfaceVariant">
                Pitches
              </ThemedText>
              <AtBatPitchChart pitches={detail.pitches} />
            </View>
          ) : null}
          {detail.hit ? (
            <View style={styles.atBatChart}>
              <ThemedText type="labelSm" themeColor="onSurfaceVariant">
                {TRAJECTORY_WORDS[detail.hit.trajectory] ?? 'In play'}
              </ThemedText>
              <View style={styles.atBatField}>
                <Field value={{ landing_x: detail.hit.x, landing_y: detail.hit.y }} />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

function ItemList({
  title,
  items,
  empty,
  details,
}: {
  title: string;
  items: InsightItem[];
  empty: string;
  details?: ReadonlyMap<string, AtBatDetail>;
}) {
  return (
    <View style={styles.section}>
      <ThemedText type="subtitle" accessibilityRole="header">
        {title}
      </ThemedText>
      {items.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">{empty}</ThemedText>
      ) : (
        items.map((raw) => {
          const detail = raw.eventId ? details?.get(raw.eventId) : undefined;
          // The count the at-bat ended in (D-158), with its other tags.
          const item = detail?.countWas ? { ...raw, tags: [`Count was ${detail.countWas}`, ...raw.tags] } : raw;
          if (detail && (detail.pitches.length > 0 || detail.hit)) {
            return <AtBatCard key={item.key} item={item} detail={detail} />;
          }
          return (
            <Card key={item.key}>
              <View accessible accessibilityLabel={[item.when, item.text, ...item.tags].filter(Boolean).join(', ')}>
                <ItemText item={item} />
              </View>
            </Card>
          );
        })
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

            <ItemList title="At-bats" items={insights.atBats} empty="No at-bats." details={data.data.atBatDetails} />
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
  atBatHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  atBatCharts: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, paddingTop: Spacing.sm },
  atBatChart: { gap: Spacing.xs, alignItems: 'center' },
  atBatField: { width: 180, height: 154 },
});
