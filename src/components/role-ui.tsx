import { useRouter, type Href } from 'expo-router';
import type { PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ListError, LoadingState, PrimaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useGameTeams } from '@/lib/game-api';
import { usePermissions } from '@/lib/permissions';

/**
 * Read-only affordances for role gating. They only hide or replace controls; the database
 * (RLS and the scoring RPCs) still decides what a user may do.
 */

export const VIEW_ONLY_LABEL = 'View only';

/** Small pill that marks a screen the user can look at but not change. */
export function ViewOnlyBadge() {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={VIEW_ONLY_LABEL}
      style={[styles.badge, { backgroundColor: theme.backgroundSelected }]}>
      <ThemedText type="smallBold" themeColor="textSecondary">
        {VIEW_ONLY_LABEL}
      </ThemedText>
    </View>
  );
}

/** Replaces the scoring controls for someone opening them without scoring rights (a deep link). */
export function NoScoringAccess({ gameId }: { gameId: string }) {
  const router = useRouter();
  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace(`/game/${gameId}` as Href);
  };
  return (
    <View style={styles.message}>
      <ViewOnlyBadge />
      <ThemedText type="subtitle" style={styles.centered}>
        You can&apos;t score this game
      </ThemedText>
      <ThemedText themeColor="textSecondary" style={styles.centered}>
        Only league staff and the staff of the scoring team can enter pitches, plays and
        substitutions. You can still follow the game and see the box score.
      </ThemedText>
      <PrimaryButton label="Back to game" onPress={back} />
    </View>
  );
}

/**
 * Renders `children` (a scoring screen) only for someone who may score the game. While the
 * game or the user's permissions are unknown nothing is shown but a spinner, so the controls
 * never flash up for a viewer.
 */
export function ScoringGuard({ gameId, children }: PropsWithChildren<{ gameId: string }>) {
  const teams = useGameTeams(gameId);
  const { canScoreGame } = usePermissions();

  if (teams.isPending) return <LoadingState />;
  if (teams.isError || !teams.data) {
    return (
      <ListError
        message={teams.error?.message ?? 'Could not load the game.'}
        onRetry={() => void teams.refetch()}
      />
    );
  }
  if (!canScoreGame(teams.data)) return <NoScoringAccess gameId={gameId} />;
  return <>{children}</>;
}

/** Replaces a form the user may not use (new team, new player, a lineup) with a short reason. */
export function NoAccess({ title, body }: { title: string; body: string }) {
  const router = useRouter();
  return (
    <View style={styles.message}>
      <ViewOnlyBadge />
      <ThemedText type="subtitle" style={styles.centered}>
        {title}
      </ThemedText>
      <ThemedText themeColor="textSecondary" style={styles.centered}>
        {body}
      </ThemedText>
      <PrimaryButton
        label="Go back"
        onPress={() => {
          if (router.canGoBack()) router.back();
          else router.replace('/' as Href);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'center',
    borderRadius: Spacing.five,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  message: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    padding: Spacing.four,
  },
  centered: { textAlign: 'center' },
});
