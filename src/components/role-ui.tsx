import { useRouter, type Href } from 'expo-router';
import type { PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ListError, LoadingState, PrimaryButton } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { useGameTeams } from '@/lib/game-api';
import { useLeague } from '@/lib/league-context';
import { usePermissions } from '@/lib/permissions';
import { LOAD_GAME_ERROR } from '@/lib/scoring-errors';
import { goBackOr } from '@/lib/nav';

/**
 * Read-only affordances for role gating. They only hide or replace controls; the database
 * (RLS and the scoring RPCs) still decides what a user may do.
 */

export const VIEW_ONLY_LABEL = 'View only';
export const OTHER_LEAGUE_TITLE = 'This game belongs to another league';
export const OTHER_LEAGUE_BODY =
  "Your roles apply in the league you are working in. If you are a member of this game's league, switch to it in Settings to score the game.";

/** Small pill that marks a screen the user can look at but not change. */
export function ViewOnlyBadge() {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={VIEW_ONLY_LABEL}
      style={[styles.badge, { backgroundColor: theme.surfaceContainerHighest }]}>
      <ThemedText type="smallBold" themeColor="onSurfaceVariant">
        {VIEW_ONLY_LABEL}
      </ThemedText>
    </View>
  );
}

/** Small pill that marks a name-only team: a name and a count of batters, no roster (D-90). */
export function NameOnlyBadge() {
  const theme = useTheme();
  return (
    <View style={[styles.badge, { backgroundColor: theme.surfaceContainerHighest }]}>
      <ThemedText type="smallBold" themeColor="onSurfaceVariant">
        Name only
      </ThemedText>
    </View>
  );
}

/**
 * Replaces a screen the user may not use (a form, a lineup, the scoring controls) with a short
 * reason and a way out. Without history to go back to it replaces the route with `fallbackHref`.
 */
export function NoAccess({
  title,
  body,
  backLabel = 'Go back',
  fallbackHref = '/',
}: {
  title: string;
  body: string;
  backLabel?: string;
  fallbackHref?: Href;
}) {
  const router = useRouter();
  const back = () => {
    goBackOr(router, fallbackHref);
  };
  return (
    <View style={styles.message}>
      <ViewOnlyBadge />
      <ThemedText type="subtitle" style={styles.centered}>
        {title}
      </ThemedText>
      <ThemedText themeColor="onSurfaceVariant" style={styles.centered}>
        {body}
      </ThemedText>
      <PrimaryButton label={backLabel} onPress={back} />
    </View>
  );
}

/** Replaces the scoring controls for someone opening them without scoring rights (a deep link). */
export function NoScoringAccess({ gameId }: { gameId: string }) {
  return (
    <NoAccess
      title="You can't score this game"
      body="Only league staff and the staff of the scoring team can enter pitches, plays and substitutions. You can still follow the game and see the box score."
      backLabel="Back to game"
      fallbackHref={`/game/${gameId}` as Href}
    />
  );
}

/**
 * Replaces the scoring controls of a game outside the active league (a deep link, a bookmark,
 * or a screen left open across a league switch): the user's roles here say nothing about it.
 */
export function OtherLeagueGame({ gameId }: { gameId: string }) {
  return (
    <NoAccess
      title={OTHER_LEAGUE_TITLE}
      body={OTHER_LEAGUE_BODY}
      backLabel="Back to game"
      fallbackHref={`/game/${gameId}` as Href}
    />
  );
}

/**
 * Renders `children` (a scoring screen) only for someone who may score the game. While the game
 * is loading nothing shows but a spinner, so the controls never flash up for a viewer. Without
 * scoring rights (including no active league yet) the read-only notice shows instead, and a
 * game of another league than the active one gets the other-league notice. A failed
 * background refetch with the game's teams still in hand keeps the screen, so a network blip
 * never unmounts a form in progress; only a query with nothing to show is an error page.
 */
export function ScoringGuard({ gameId, children }: PropsWithChildren<{ gameId: string }>) {
  const teams = useGameTeams(gameId);
  const { canScoreGame } = usePermissions();
  const { activeLeague } = useLeague();

  if (teams.isPending) return <LoadingState />;
  if (!teams.data) {
    return (
      <ListError
        message={friendlyLoadError(teams.error, LOAD_GAME_ERROR)}
        onRetry={() => void teams.refetch()}
      />
    );
  }
  if (activeLeague && teams.data.leagueId !== activeLeague.id) {
    return <OtherLeagueGame gameId={gameId} />;
  }
  if (!canScoreGame(teams.data)) return <NoScoringAccess gameId={gameId} />;
  return <>{children}</>;
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'center',
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
  },
  message: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  centered: { textAlign: 'center' },
});
