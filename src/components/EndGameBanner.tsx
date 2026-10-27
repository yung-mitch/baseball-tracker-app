import { useRouter, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, SecondaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { confirmAction, confirmDestructive } from '@/lib/confirm';
import { useEndGame } from '@/lib/game-api';
import { isMidAtBat, type GameState } from '@/lib/game-state';

export const END_GAME_BLOCKED = 'Finish or undo the current at-bat first.';

/**
 * Ending a game from the scoring screens: the manual "End game" (after a confirmation) and the
 * end-of-game question (`promptEnd`, asked once when `shouldPromptEnd` says so). Both send
 * `end_game` with the version of the state they were asked about, then leave for the games list.
 * `end_game` refuses a game that is mid at-bat, so neither asks then.
 */
export function useEndGameFlow(gameId: string) {
  const router = useRouter();
  const endGame = useEndGame(gameId);
  const end = (state: GameState) =>
    endGame.mutate(
      { expectedVersion: state.version },
      { onSuccess: () => router.replace('/games' as Href) }
    );
  const canEnd = (state: GameState) =>
    state.status === 'in_progress' && !isMidAtBat(state) && !endGame.isPending;
  return {
    endGame,
    confirmEnd: (state: GameState) => {
      if (!canEnd(state)) return;
      confirmDestructive(
        {
          title: 'End this game?',
          message: 'The game becomes final and no more pitches can be scored.',
          confirmLabel: 'End game',
        },
        () => end(state)
      );
    },
    promptEnd: (state: GameState, question: string) => {
      if (!canEnd(state)) return;
      confirmAction({ title: 'End the game?', message: question, confirmLabel: 'End game' }, () => end(state));
    },
  };
}

/**
 * What stays on the game once the scorer has declined the end-of-game question: the same wording
 * (`endPromptCopy`) and an "End game" button, so the suggestion is not lost. Shown to scorers only.
 * Nothing ends by itself; `blockedHint` explains a disabled button (an at-bat is still open).
 */
export function EndGameBanner({
  text,
  onEnd,
  disabled,
  loading,
  blockedHint,
  error,
}: {
  text: string;
  onEnd: () => void;
  disabled?: boolean;
  loading?: boolean;
  blockedHint?: string | null;
  error?: string | null;
}) {
  const theme = useTheme();
  return (
    <View
      testID="end-game-banner"
      accessibilityRole="alert"
      style={[styles.box, { backgroundColor: theme.backgroundSelected }]}>
      <ThemedText type="smallBold" style={styles.text}>
        {text}
      </ThemedText>
      <SecondaryButton
        label="End game"
        disabled={disabled}
        loading={loading}
        onPress={onEnd}
      />
      {disabled && blockedHint ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.text}>
          {blockedHint}
        </ThemedText>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.two },
  text: { textAlign: 'center' },
});
