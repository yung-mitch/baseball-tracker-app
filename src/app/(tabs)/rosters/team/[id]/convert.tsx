import { useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  Card,
  EmptyState,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  SelectField,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { confirmAction } from '@/lib/confirm';
import {
  buildConvertMappings,
  convertErrorMessage,
  placeholderLabel,
  type ConvertChoice,
  type NameOnlyPlaceholder,
} from '@/lib/convert-team';
import { fullName } from '@/lib/format';
import { useGoBackOr } from '@/lib/nav';
import { usePermissions } from '@/lib/permissions';
import { useLeaguePlayers, useTeams, type Team } from '@/lib/roster-api';
import { useConvertNameOnlyTeam, useNameOnlyPlaceholders } from '@/lib/team-api';

export const CONVERT_LOAD_ERROR = "Couldn't load this team's games.";
const KEEP = 'keep';
const NEW = 'new';

/**
 * One placeholder's pick: leave it, a league player, or a new player typed here. Once a league
 * player is picked the row folds to one line with Change (D-157).
 */
function PlaceholderRow({
  placeholder,
  choice,
  playerIds,
  playerName,
  onChange,
}: {
  placeholder: NameOnlyPlaceholder;
  choice: ConvertChoice;
  playerIds: readonly string[];
  playerName: (id: string) => string;
  onChange: (next: ConvertChoice) => void;
}) {
  const theme = useTheme();
  const [editing, setEditing] = useState(false);
  const label = placeholderLabel(placeholder.slot);
  const games = `${placeholder.games} ${placeholder.games === 1 ? 'game' : 'games'}`;
  const value = choice.kind === 'keep' ? KEEP : choice.kind === 'new' ? NEW : choice.playerId;
  if (choice.kind === 'player' && !editing) {
    const who = playerName(choice.playerId);
    return (
      <View style={[styles.done, { backgroundColor: theme.surfaceContainer }]}>
        <ThemedText type="small" style={styles.flex} accessibilityLabel={`${label} is ${who}, ${games}`}>
          <ThemedText type="smallBold">{`${label} → ${who}`}</ThemedText>
          {` · ${games}`}
        </ThemedText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Change ${label}`}
          hitSlop={8}
          onPress={() => setEditing(true)}
          style={styles.change}>
          <ThemedText type="smallBold" style={{ color: theme.primary }}>
            Change
          </ThemedText>
        </Pressable>
      </View>
    );
  }
  return (
    <Card>
      <ThemedText type="smallBold">{`${label} · ${games}`}</ThemedText>
      <SelectField
        label={`${label} is`}
        options={[KEEP, NEW, ...playerIds]}
        value={value}
        onChange={(next) => {
          if (next === null || next === KEEP) onChange({ kind: 'keep' });
          else if (next === NEW) onChange({ kind: 'new', firstName: '', lastName: '' });
          else {
            setEditing(false);
            onChange({ kind: 'player', playerId: next });
          }
        }}
        formatLabel={(option) =>
          option === KEEP ? `Leave as ${label}` : option === NEW ? 'A new player…' : playerName(option)
        }
      />
      {choice.kind === 'new' ? (
        <View style={styles.names}>
          <TextField
            label={`${label} first name`}
            value={choice.firstName}
            onChangeText={(firstName) => onChange({ ...choice, firstName })}
            autoCapitalize="words"
          />
          <TextField
            label={`${label} last name`}
            value={choice.lastName}
            onChangeText={(lastName) => onChange({ ...choice, lastName })}
            autoCapitalize="words"
          />
        </View>
      ) : null}
    </Card>
  );
}

function ConvertForm({ team }: { team: Team }) {
  const goBack = useGoBackOr(`/rosters/team/${team.id}` as Href);
  const placeholders = useNameOnlyPlaceholders(team.id);
  const players = useLeaguePlayers();
  const convert = useConvertNameOnlyTeam();
  const [choices, setChoices] = useState<ReadonlyMap<string, ConvertChoice>>(new Map());
  const [error, setError] = useState<string | null>(null);

  if (placeholders.isError || players.isError) {
    return (
      <ListError
        message={CONVERT_LOAD_ERROR}
        onRetry={() => {
          void placeholders.refetch();
          void players.refetch();
        }}
      />
    );
  }
  if (!placeholders.data || !players.data) return <LoadingState />;

  const names = new Map(players.data.map((p) => [p.id, fullName(p.firstName, p.lastName)]));
  const playerIds = [...players.data]
    .sort((a, b) => (names.get(a.id) ?? '').localeCompare(names.get(b.id) ?? ''))
    .map((p) => p.id);
  const assigned = placeholders.data.filter((ph) => (choices.get(ph.playerId)?.kind ?? 'keep') !== 'keep').length;
  const choose = (id: string, next: ConvertChoice) => {
    setError(null);
    setChoices(new Map(choices).set(id, next));
  };

  const onConvert = () => {
    const built = buildConvertMappings(placeholders.data, choices);
    if (built.error) {
      setError(built.error);
      return;
    }
    const credited = built.mappings.length;
    confirmAction(
      {
        title: `Convert ${team.name}`,
        message:
          credited === 0
            ? `${team.name} gets a full roster you manage like any other team. Its past games stay credited to its placeholders.`
            : `${team.name} gets a full roster, and its past games are credited to the ${credited === 1 ? 'player' : `${credited} players`} you picked. This can't be undone.`,
        confirmLabel: 'Convert',
      },
      () => {
        convert.mutate(
          { teamId: team.id, mappings: built.mappings },
          { onSuccess: () => goBack(), onError: (e) => setError(convertErrorMessage(e)) }
        );
      }
    );
  };

  return (
    <FormScreen>
      <ThemedText>
        {`${team.name} becomes a team with a full roster: you add its players, set lineups and keep its pitch counts like any other team.`}
      </ThemedText>
      {placeholders.data.length > 0 ? (
        <>
          <ThemedText type="small" themeColor="onSurfaceVariant">
            Its past games were scored with placeholders. Pick who each one was to move their stats to that
            player and onto the roster, or leave it as it is.
          </ThemedText>
          <ThemedText type="smallBold" accessibilityLiveRegion="polite">
            {`${assigned} of ${placeholders.data.length} assigned`}
          </ThemedText>
          {placeholders.data.map((ph) => (
            <PlaceholderRow
              key={ph.playerId}
              placeholder={ph}
              choice={choices.get(ph.playerId) ?? { kind: 'keep' }}
              playerIds={playerIds}
              playerName={(id) => names.get(id) ?? 'Unnamed player'}
              onChange={(next) => choose(ph.playerId, next)}
            />
          ))}
        </>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton label="Convert to full roster" loading={convert.isPending} onPress={onConvert} />
    </FormScreen>
  );
}

/**
 * Converts a name-only team to a rostered one (D-155): owners only. Each placeholder its past
 * games used can be credited to a league player or a new one.
 */
export default function ConvertTeamScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const teams = useTeams();
  const { isOwner } = usePermissions();

  if (teams.isPending) return <LoadingState />;
  if (!teams.data) {
    return <ListError message="Could not load the teams." onRetry={() => void teams.refetch()} />;
  }
  const team = teams.data.find((t) => t.id === id);
  if (!team) {
    return (
      <EmptyState
        title="Team not found"
        body="This team is not in the league you are working in. It may belong to another league, or it was removed."
      />
    );
  }
  if (!isOwner) {
    return (
      <NoAccess
        title="You can't convert this team"
        body="Only owners can give a name-only team a full roster."
        backLabel="Back to team"
        fallbackHref={`/rosters/team/${id}` as Href}
      />
    );
  }
  if (team.kind !== 'name_only') {
    return <EmptyState title="Already a full roster" body={`${team.name} already has a roster you manage.`} />;
  }
  return <ConvertForm team={team} />;
}

const styles = StyleSheet.create({
  names: { gap: Spacing.sm },
  flex: { flex: 1 },
  done: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderRadius: Spacing.sm,
    paddingHorizontal: Spacing.md,
    minHeight: 48,
  },
  change: { minHeight: 32, justifyContent: 'center' },
});
