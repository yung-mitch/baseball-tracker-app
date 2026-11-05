import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';

import { BoxScoreSections } from '@/components/BoxScoreSections';
import { ThemedView } from '@/components/themed-view';
import { ListError, LoadingState } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useLiveGame } from '@/hooks/use-live-game';
import { friendlyLoadError } from '@/lib/friendly-error';
import { useBoxScore, useGameState } from '@/lib/game-api';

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
    body = (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}>
        <BoxScoreSections box={box.data} />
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
    padding: Spacing.md,
    gap: Spacing.lg,
  },
});
