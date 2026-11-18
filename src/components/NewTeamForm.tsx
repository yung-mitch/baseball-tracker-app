import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ColorField } from '@/components/ColorField';
import { NoAccess } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ErrorText, FormScreen, HeaderButton, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { usePermissions } from '@/lib/permissions';
import { useCreateTeam } from '@/lib/roster-api';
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

const EMPTY: TeamInput = { name: '', shortName: '', abbreviation: '', primaryColor: '', secondaryColor: '' };

/**
 * The New team form: name, short name, abbreviation and colours (D-138). Hosted by
 * `/rosters/new-team`, and by the schedule-game and new-game flows so a team can be added without
 * leaving them (D-139). `onDone` gets the new team's id; `onCancel` leaves without one.
 */
function NewTeamFormBody({ onDone, onCancel }: { onDone: (teamId: string) => void; onCancel: () => void }) {
  const createTeam = useCreateTeam();
  const [form, setForm] = useState<TeamInput>(EMPTY);
  const [errors, setErrors] = useState<TeamInputErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const edit = (patch: Partial<TeamInput>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    if (inFlight.current) return;
    const checked = validateTeamInput(form);
    setErrors(checked.errors ?? {});
    setSaveError(null);
    if (checked.errors) return;

    inFlight.current = true;
    try {
      const id = await createTeam.mutateAsync(form);
      onDone(id);
    } catch (e) {
      setSaveError(teamErrorMessage(e));
    } finally {
      inFlight.current = false;
    }
  }

  const preview = {
    name: form.name || 'New team',
    abbreviation: form.abbreviation.trim().toUpperCase() || null,
    primaryColor: isHexColor(form.primaryColor.trim()) ? form.primaryColor.trim() : null,
  };

  return (
    <FormScreen>
      <Stack.Screen
        options={{
          headerLeft: () => <HeaderButton label="Cancel" onPress={onCancel} />,
          headerRight: () => (
            <HeaderButton label="Save" bold disabled={createTeam.isPending} onPress={() => void save()} />
          ),
        }}
      />
      <View style={styles.preview}>
        <TeamBadge team={preview} size="md" />
        <ThemedText type="smallBold" numberOfLines={1} style={styles.flex}>
          {form.name.trim() || 'New team'}
        </ThemedText>
      </View>
      <TextField
        label="Team name"
        value={form.name}
        onChangeText={(name) => edit({ name })}
        error={errors.name}
        autoCapitalize="words"
        maxLength={MAX_TEAM_NAME_LENGTH}
        autoFocus
        returnKeyType="next"
        editable={!createTeam.isPending}
      />
      <TextField
        label="Short name (optional)"
        value={form.shortName}
        onChangeText={(shortName) => edit({ shortName })}
        error={errors.shortName}
        autoCapitalize="characters"
        maxLength={MAX_SHORT_NAME_LENGTH}
        editable={!createTeam.isPending}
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
        editable={!createTeam.isPending}
      />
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
    </FormScreen>
  );
}

/** Creating a team is for league staff; anyone else who lands here (a deep link) gets a notice. */
export function NewTeamForm(props: { onDone: (teamId: string) => void; onCancel: () => void }) {
  const { canManageLeague } = usePermissions();
  if (!canManageLeague) {
    return <NoAccess title="You can't add teams" body="Only owners can add teams to the league." />;
  }
  return <NewTeamFormBody {...props} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  preview: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
});
