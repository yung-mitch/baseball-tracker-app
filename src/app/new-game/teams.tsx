import { Stack, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import {
  ErrorText,
  FormScreen,
  HeaderButton,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { SAME_TEAM_MESSAGE } from '@/lib/lineup';
import { choiceOf, useNewGame, type Side } from '@/lib/new-game-store';
import { useGoBackOr } from '@/lib/nav';
import { usePermissions } from '@/lib/permissions';
import { useTeams, type Team } from '@/lib/roster-api';
import { matchTeamByName, normalizeTeamName, sideLabel, type SideChoice } from '@/lib/team-pick';

/** The longest team name the database takes (`private.trim_name` check in `create_adhoc_game`). */
const MAX_NAME_LENGTH = 60;

/**
 * One side: the league's teams (name-only ones marked), then "Type a name" for a team that is not
 * in the list. A typed name that matches a team (case and surrounding space ignored, as the
 * database does) selects that team here, before anything is submitted.
 */
function TeamChoice({
  side,
  label,
  teams,
  selectedId,
  blockedId,
  onSelect,
  onType,
}: {
  side: Side;
  label: string;
  teams: Team[];
  selectedId: string | null;
  blockedId: string | null;
  onSelect: (id: string) => void;
  /** A new typed name; the screen resolves it to a team or keeps it as a name. */
  onType: (side: Side, text: string) => void;
}) {
  const theme = useTheme();
  // What was typed stays in the box even when it selected a team, so typing is not fought.
  const [typed, setTyped] = useState('');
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
              onPress={() => {
                setTyped('');
                onSelect(team.id);
              }}
              style={({ pressed }) => [
                styles.row,
                { backgroundColor: selected ? theme.primaryContainer : theme.surfaceContainer },
                (pressed || blocked) && styles.dim,
              ]}>
              <ThemedText style={{ color: selected ? theme.onPrimaryFill : theme.onSurface, fontWeight: '600' }}>
                {team.name}
              </ThemedText>
              {team.kind === 'name_only' ? (
                <ThemedText
                  type="small"
                  style={{ color: selected ? theme.onPrimaryFill : theme.onSurfaceVariant }}>
                  Name only
                </ThemedText>
              ) : null}
              {blocked ? (
                <ThemedText type="small" themeColor="onSurfaceVariant">
                  Already chosen
                </ThemedText>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      <TextField
        label={`${label} name`}
        placeholder="Type a name"
        value={typed}
        maxLength={MAX_NAME_LENGTH}
        autoCapitalize="words"
        autoCorrect={false}
        onChangeText={(text) => {
          setTyped(text);
          onType(side, text);
        }}
      />
    </View>
  );
}

const TEAMS_LOAD_ERROR = "Couldn't load the teams. Check your connection and try again.";

/** Shown when neither side is a rostered team: a game needs a roster to score from. */
export const NEEDS_ROSTER_MESSAGE =
  "Pick at least one of your league's teams — a game needs a roster to score.";

const picked = (c: SideChoice): boolean => c.teamId !== null || normalizeTeamName(c.name) !== '';

export default function NewGameTeams() {
  const router = useRouter();
  const goBack = useGoBackOr('/games');
  const store = useNewGame();
  const { canManageLeague } = usePermissions();
  const { data, isPending, isError, error, refetch } = useTeams();

  const home = choiceOf(store, 'home');
  const away = choiceOf(store, 'away');
  const same =
    picked(home) &&
    picked(away) &&
    (home.teamId !== null || away.teamId !== null
      ? home.teamId === away.teamId
      : normalizeTeamName(home.name) === normalizeTeamName(away.name));

  // Both sides name-only (typed, or a name-only team from the list) has no roster to score from.
  const hasRoster = (c: SideChoice) =>
    c.teamId !== null && (data ?? []).some((t) => t.id === c.teamId && t.kind === 'rostered');
  const needsRoster = picked(home) && picked(away) && !hasRoster(home) && !hasRoster(away);
  // No team to score from at all: offer to create one up front (D-139).
  const noRosteredTeam = !!data && !data.some((t) => t.kind === 'rostered');

  let body;
  if (isPending) {
    body = <LoadingState />;
  } else if (isError) {
    body = <ListError message={friendlyLoadError(error, TEAMS_LOAD_ERROR)} onRetry={() => void refetch()} />;
  } else {
    const onType = (side: Side, text: string) => {
      const match = matchTeamByName(data, text);
      if (match) store.setTeamId(side, match.id);
      else store.setName(side, text);
    };
    body = (
      <FormScreen>
        <TeamChoice
          side="home"
          label="Home team"
          teams={data}
          selectedId={store.homeTeamId}
          blockedId={store.awayTeamId}
          onSelect={(id) => store.setTeamId('home', id)}
          onType={onType}
        />
        <TeamChoice
          side="away"
          label="Away team"
          teams={data}
          selectedId={store.awayTeamId}
          blockedId={store.homeTeamId}
          onSelect={(id) => store.setTeamId('away', id)}
          onType={onType}
        />
        {same ? <ErrorText>{SAME_TEAM_MESSAGE}</ErrorText> : null}
        {needsRoster && !same ? <ErrorText>{NEEDS_ROSTER_MESSAGE}</ErrorText> : null}
        {canManageLeague && (needsRoster || noRosteredTeam) ? (
          <SecondaryButton
            label="Create a team"
            onPress={() =>
              router.push({
                pathname: '/new-game/new-team',
                // Fill the side that has no roster yet; home when neither does.
                params: { side: hasRoster(home) ? 'away' : 'home' },
              } as unknown as Href)
            }
          />
        ) : null}
        {noRosteredTeam && !canManageLeague ? (
          <ThemedText type="small" themeColor="onSurfaceVariant">
            Your league has no team with a roster yet. Ask an owner to create one.
          </ThemedText>
        ) : null}
        <ThemedText type="small" themeColor="onSurfaceVariant">
          {[sideLabel(away, data), sideLabel(home, data)].every(Boolean)
            ? `${sideLabel(away, data)} at ${sideLabel(home, data)}`
            : 'Pick a team or type a name for each side.'}
        </ThemedText>
        <PrimaryButton
          label="Next"
          disabled={!picked(home) || !picked(away) || same || needsRoster}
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
