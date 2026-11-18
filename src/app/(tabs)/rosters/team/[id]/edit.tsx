import { useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ColorField } from '@/components/ColorField';
import { NoAccess } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import {
  EmptyState,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { usePermissions } from '@/lib/permissions';
import { useTeams, type Team } from '@/lib/roster-api';
import {
  defaultAbbreviation,
  isHexColor,
  MAX_ABBREVIATION_LENGTH,
  MAX_SHORT_NAME_LENGTH,
  MAX_TEAM_NAME_LENGTH,
  teamErrorMessage,
  validateTeamInput,
  type TeamInput,
  type TeamInputErrors,
} from '@/lib/team';
import { useUpdateTeam } from '@/lib/team-api';
import { useGoBackOr } from '@/lib/nav';

const toForm = (team: Team): TeamInput => ({
  name: team.name,
  shortName: team.shortName ?? '',
  abbreviation: team.abbreviation ?? '',
  primaryColor: team.primaryColor ?? '',
  secondaryColor: team.secondaryColor ?? '',
});

function TeamEditForm({ team }: { team: Team }) {
  const goBack = useGoBackOr(`/rosters/team/${team.id}` as Href);
  const update = useUpdateTeam();
  // null until the user edits a field; until then the form shows the saved values.
  const [draft, setDraft] = useState<TeamInput | null>(null);
  const [errors, setErrors] = useState<TeamInputErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const form = draft ?? toForm(team);
  const edit = (patch: Partial<TeamInput>) => setDraft({ ...form, ...patch });

  async function onSave() {
    const checked = validateTeamInput(form);
    setErrors(checked.errors ?? {});
    setSaveError(null);
    if (checked.errors) return;
    try {
      await update.mutateAsync({ teamId: team.id, ...form });
      goBack();
    } catch (e) {
      setSaveError(teamErrorMessage(e));
    }
  }

  const preview = {
    name: form.name,
    abbreviation: form.abbreviation.trim().toUpperCase() || null,
    primaryColor: isHexColor(form.primaryColor.trim()) ? form.primaryColor.trim() : null,
  };

  return (
    <FormScreen>
      <View style={styles.preview}>
        <TeamBadge team={preview} size="md" />
        <ThemedText type="smallBold" numberOfLines={1} style={styles.flex}>
          {form.name.trim() || team.name}
        </ThemedText>
      </View>
      <TextField
        label="Team name"
        value={form.name}
        onChangeText={(name) => edit({ name })}
        autoCapitalize="words"
        maxLength={MAX_TEAM_NAME_LENGTH}
        error={errors.name}
      />
      <TextField
        label="Short name (optional)"
        value={form.shortName}
        onChangeText={(shortName) => edit({ shortName })}
        maxLength={MAX_SHORT_NAME_LENGTH}
        error={errors.shortName}
      />
      <TextField
        label="Abbreviation (optional)"
        value={form.abbreviation}
        onChangeText={(abbreviation) => edit({ abbreviation })}
        placeholder={defaultAbbreviation(form.name)}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={MAX_ABBREVIATION_LENGTH}
        error={errors.abbreviation}
      />
      <ThemedText type="small" themeColor="onSurfaceVariant">
        Shown on the team&apos;s badge. Leave it blank to use the first letters of the name.
      </ThemedText>
      <ColorField
        label="Primary colour"
        value={form.primaryColor}
        onChange={(primaryColor) => edit({ primaryColor })}
        error={errors.primaryColor}
      />
      <ColorField
        label="Secondary colour"
        value={form.secondaryColor}
        onChange={(secondaryColor) => edit({ secondaryColor })}
        error={errors.secondaryColor}
      />
      {saveError ? <ErrorText>{saveError}</ErrorText> : null}
      <PrimaryButton
        label="Save"
        loading={update.isPending}
        disabled={draft === null}
        onPress={() => void onSave()}
      />
    </FormScreen>
  );
}

/**
 * A team's details and colours. The team's manager and league staff edit them
 * (`canManageTeam`, mirroring `private.is_team_manager`); anyone else who lands here (a deep
 * link) gets a notice. Only a team of the active league is shown.
 */
export default function TeamEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const teams = useTeams();
  const { canManageTeam } = usePermissions();

  if (teams.isPending) return <LoadingState />;
  if (!teams.data) {
    return (
      <ListError
        message={teamErrorMessage(teams.error, 'Could not load the teams.')}
        onRetry={() => void teams.refetch()}
      />
    );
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
  if (!canManageTeam(id)) {
    return (
      <NoAccess
        title="You can't edit this team"
        body="Only owners can change its name, abbreviation and colours."
        backLabel="Back to team"
        fallbackHref={`/rosters/team/${id}` as Href}
      />
    );
  }
  return <TeamEditForm team={team} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  preview: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
});
