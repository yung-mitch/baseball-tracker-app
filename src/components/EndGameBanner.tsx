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
 * `end_game` with the version of the state they were asked about, then open the game's results.
 * With an end suggested (`end_reason`) either may end the game mid at-bat: a wild pitch, passed
 * ball, balk or steal of home can bring in a walk-off or mercy run with the batter still up.
 * `end_game` accepts that and leaves the open at-bat uncharged (D-52). With no end suggested,
 * the plain "End game" waits for the at-bat to close (`END_GAME_BLOCKED`).
 */
export function useEndGameFlow(gameId: string) {
  const router = useRouter();
  const endGame = useEndGame(gameId);
  const end = (state: GameState) =>
    endGame.mutate(
      { expectedVersion: state.version },
      // The game is over: replace so Back does not reopen the scoring screens.
      { onSuccess: () => router.replace(`/game/${gameId}/results?ended=1` as Href) }
    );
  const canEnd = (state: GameState) =>
    state.status === 'in_progress' &&
    (state.end_reason !== null || !isMidAtBat(state)) &&
    !endGame.isPending;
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
 * Nothing ends by itself. The button works mid at-bat too (see `useEndGameFlow`); `disabled` is
 * for a screen that is busy with another write.
 */
export function EndGameBanner({
  text,
  onEnd,
  disabled,
  loading,
  error,
}: {
  text: string;
  onEnd: () => void;
  disabled?: boolean;
  loading?: boolean;
  error?: string | null;
}) {
  const theme = useTheme();
  return (
    <View
      testID="end-game-banner"
      accessibilityRole="alert"
      style={[styles.box, { backgroundColor: theme.surfaceContainerHighest }]}>
      <ThemedText type="smallBold" style={styles.text}>
        {text}
      </ThemedText>
      <SecondaryButton
        label="End game"
        disabled={disabled}
        loading={loading}
        onPress={onEnd}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: Spacing.sm, padding: Spacing.md, gap: Spacing.sm },
  text: { textAlign: 'center' },
});
