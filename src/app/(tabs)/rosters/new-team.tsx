import { Stack, useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { NoAccess } from '@/components/role-ui';
import { ErrorText, FormScreen, HeaderButton, TextField } from '@/components/ui';
import { usePermissions } from '@/lib/permissions';
import { useCreateTeam } from '@/lib/roster-api';

function NewTeamForm() {
  const router = useRouter();
  const createTeam = useCreateTeam();
  const [name, setName] = useState('');
  const [shortName, setShortName] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const nameError = name.trim() ? null : 'Enter a team name.';
  const shortNameError = shortName.trim().length > 8 ? 'Use 8 characters or fewer.' : null;

  async function save() {
    if (inFlight.current) return;
    setSubmitted(true);
    setSaveError(null);
    if (nameError || shortNameError) return;

    inFlight.current = true;
    try {
      await createTeam.mutateAsync({ name, shortName });
      router.back();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save the team.');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <FormScreen>
      <Stack.Screen
        options={{
          headerLeft: () => <HeaderButton label="Cancel" onPress={() => router.back()} />,
          headerRight: () => (
            <HeaderButton label="Save" bold disabled={createTeam.isPending} onPress={() => void save()} />
          ),
        }}
      />
      <TextField
        label="Team name"
        value={name}
        onChangeText={setName}
        error={submitted ? nameError : null}
        autoCapitalize="words"
        autoFocus
        returnKeyType="next"
        editable={!createTeam.isPending}
      />
      <TextField
        label="Short name (optional)"
        value={shortName}
        onChangeText={setShortName}
        error={submitted ? shortNameError : null}
        autoCapitalize="characters"
        maxLength={12}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        editable={!createTeam.isPending}
      />
      {saveError ? <ErrorText>{saveError}</ErrorText> : null}
    </FormScreen>
  );
}

/** Creating a team is for league staff; anyone else who lands here (a deep link) gets a notice. */
export default function NewTeamScreen() {
  const { canManageLeague } = usePermissions();
  if (!canManageLeague) {
    return (
      <NoAccess title="You can't add teams" body="Only league staff can add teams to the league." />
    );
  }
  return <NewTeamForm />;
}
