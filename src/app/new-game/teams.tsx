import { Stack, useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import {
  EmptyState,
  FormScreen,
  HeaderButton,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { useNewGame } from '@/lib/new-game-store';
import { useTeams, type Team } from '@/lib/roster-api';
import { useGoBackOr } from '@/lib/nav';

function TeamChoice({
  label,
  teams,
  selectedId,
  blockedId,
  onSelect,
}: {
  label: string;
  teams: Team[];
  selectedId: string | null;
  blockedId: string | null;
  onSelect: (id: string) => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.group}>
      <ThemedText type="smallBold">{label}</ThemedText>
      <View accessibilityRole="radiogroup" style={styles.group}>
        {teams.map((team) => {
          const selected = team.id === selectedId;
          const blocked = team.id === blockedId;
          return (
            <Pressable
              key={team.id}
              accessibilityRole="radio"
              accessibilityLabel={`${label} ${team.name}`}
              accessibilityHint={blocked ? 'Already chosen for the other side' : undefined}
              accessibilityState={{ selected, disabled: blocked }}
              disabled={blocked}
              onPress={() => onSelect(team.id)}
              style={({ pressed }) => [
                styles.row,
                { backgroundColor: selected ? theme.primaryContainer : theme.surfaceContainer },
                (pressed || blocked) && styles.dim,
              ]}>
              <ThemedText style={{ color: selected ? theme.onPrimaryFill : theme.onSurface, fontWeight: '600' }}>
                {team.name}
              </ThemedText>
              {blocked ? (
                <ThemedText type="small" themeColor="onSurfaceVariant">
                  Already chosen
                </ThemedText>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const TEAMS_LOAD_ERROR = "Couldn't load the teams. Check your connection and try again.";

export default function NewGameTeams() {
  const router = useRouter();
  const goBack = useGoBackOr('/games');
  const { homeTeamId, awayTeamId, setHomeTeamId, setAwayTeamId } = useNewGame();
  const { data, isPending, isError, error, refetch } = useTeams();

  let body;
  if (isPending) {
    body = <LoadingState />;
  } else if (isError) {
    body = <ListError message={friendlyLoadError(error, TEAMS_LOAD_ERROR)} onRetry={() => void refetch()} />;
  } else if (data.length < 2) {
    body = (
      <EmptyState
        title="Add two teams first"
        body="A game needs a home team and an away team. Add them from the Rosters tab."
        actionLabel="Close"
        onAction={() => goBack()}
      />
    );
  } else {
    body = (
      <FormScreen>
        <TeamChoice
          label="Home team"
          teams={data}
          selectedId={homeTeamId}
          blockedId={awayTeamId}
          onSelect={setHomeTeamId}
        />
        <TeamChoice
          label="Away team"
          teams={data}
          selectedId={awayTeamId}
          blockedId={homeTeamId}
          onSelect={setAwayTeamId}
        />
        <PrimaryButton
          label="Next"
          disabled={!homeTeamId || !awayTeamId || homeTeamId === awayTeamId}
          onPress={() => router.push('/new-game/lineup-away')}
        />
      </FormScreen>
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerLeft: () => <HeaderButton label="Cancel" onPress={() => goBack()} />,
        }}
      />
      {body}
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: Spacing.sm },
  row: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  dim: { opacity: 0.5 },
});
