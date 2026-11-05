import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { GameRow } from '@/components/GameRow';
import { MonthGrid } from '@/components/MonthGrid';
import { ThemedText } from '@/components/themed-text';
import { EmptyState } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { dayLabel, gameDay, gamesByDay, initialCalendarMonth } from '@/lib/calendar';
import type { GameListItem } from '@/lib/games-api';
import { fromUtcIso } from '@/lib/schedule';

/**
 * A season's games on a month grid (`MonthGrid`): days with games are marked, and pressing a day
 * lists that day's games below as the Games list's rows. Days are in the league's zone (`timeZone`,
 * which the caller has checked this device can use). Opens on today's month, or the first game
 * day's when every game is still to come. A game with no time sits on the day it was created
 * (`gameDay`).
 */
export function SeasonCalendar({
  games,
  timeZone,
  onOpen,
}: {
  games: readonly GameListItem[];
  timeZone: string;
  onOpen: (gameId: string) => void;
}) {
  const byDay = gamesByDay(games, timeZone, gameDay);
  const [month, setMonth] = useState(() =>
    initialCalendarMonth(fromUtcIso(new Date().toISOString(), timeZone).date, [...byDay.keys()])
  );
  const [selected, setSelected] = useState<string | null>(null);
  const dayGames = selected ? (byDay.get(selected) ?? []) : [];

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <MonthGrid
        year={month.year}
        month={month.month}
        selected={selected}
        marked={new Set(byDay.keys())}
        onSelect={setSelected}
        onMonthChange={setMonth}
      />
      {selected ? (
        <View style={styles.day}>
          <ThemedText type="labelSm" themeColor="onSurfaceVariant" accessibilityRole="header">
            {dayLabel(selected)}
          </ThemedText>
          {dayGames.length === 0 ? (
            <EmptyState title="No games this day" body="Days with games have a dot." />
          ) : (
            dayGames.map((game, i) => (
              <GameRow
                key={game.id}
                game={game}
                timeZone={timeZone}
                onPress={() => onOpen(game.id)}
                first={i === 0}
                last={i === dayGames.length - 1}
                live={game.status === 'in_progress'}
              />
            ))
          )}
        </View>
      ) : (
        <ThemedText type="small" themeColor="onSurfaceVariant">
          Pick a day to see its games.
        </ThemedText>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: Spacing.md,
  },
  day: { gap: Spacing.sm },
});
