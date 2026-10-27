import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BaserunningNotes, BattingTable, PitchingTable } from '@/components/BoxScoreTables';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ListError, LoadingState } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useLiveGame } from '@/hooks/use-live-game';
import { friendlyLoadError } from '@/lib/friendly-error';
import { useBoxScore, useGameState } from '@/lib/game-api';
import type { BattingLine, BattingTotals, PitchingLine } from '@/lib/box-score';
import { sumBatting } from '@/lib/box-score';

function Section({
  title,
  batting,
  battingTotals,
  pitching,
}: {
  title: string;
  batting: BattingLine[];
  battingTotals: BattingTotals | null;
  pitching: PitchingLine[];
}) {
  return (
    <View style={styles.section}>
      <ThemedText type="subtitle" accessibilityRole="header">
        {title}
      </ThemedText>
      <BattingTable lines={batting} totals={battingTotals} />
      <PitchingTable lines={pitching} />
      <BaserunningNotes batting={batting} pitching={pitching} />
    </View>
  );
}

export default function BoxScoreScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const box = useBoxScore(id);
  // A box score opened mid-game follows it live (D-64).
  const status = useGameState(id).data?.status;
  useLiveGame(id, status === 'in_progress');

  let body;
  if (box.isPending) {
    body = <LoadingState />;
  } else if (box.isError || !box.data) {
    body = (
      <ListError
        message={friendlyLoadError(box.error, "Couldn't load the box score. Check your connection and try again.")}
        onRetry={() => box.refetch()}
      />
    );
  } else {
    const { away, home, unassigned } = box.data;
    const hasOthers = unassigned.batting.length > 0 || unassigned.pitching.length > 0;
    body = (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}>
        <Section
          title={`${away.name} (away)`}
          batting={away.batting}
          battingTotals={away.battingTotals}
          pitching={away.pitching}
        />
        <Section
          title={`${home.name} (home)`}
          batting={home.batting}
          battingTotals={home.battingTotals}
          pitching={home.pitching}
        />
        {hasOthers ? (
          <Section
            title="Other players"
            batting={unassigned.batting}
            battingTotals={unassigned.batting.length > 0 ? sumBatting(unassigned.batting) : null}
            pitching={unassigned.pitching}
          />
        ) : null}
      </ScrollView>
    );
  }

  return <ThemedView style={styles.flex}>{body}</ThemedView>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.three,
    gap: Spacing.four,
  },
  section: { gap: Spacing.two },
});
