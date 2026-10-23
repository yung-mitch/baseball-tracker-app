import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import { NoAccess } from '@/components/role-ui';
import { ChipGroup, ErrorText, FormScreen, HeaderButton, TextField } from '@/components/ui';
import { usePermissions } from '@/lib/permissions';
import {
  POSITIONS,
  useCreatePlayer,
  type Bats,
  type Position,
  type Throws,
} from '@/lib/roster-api';

const BATS: readonly Bats[] = ['L', 'R', 'S'];
const THROWS: readonly Throws[] = ['L', 'R'];

function NewPlayerForm({ teamId }: { teamId: string }) {
  const router = useRouter();
  const createPlayer = useCreatePlayer();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [jerseyNumber, setJerseyNumber] = useState('');
  const [position, setPosition] = useState<Position | null>(null);
  const [bats, setBats] = useState<Bats | null>(null);
  const [throws, setThrows] = useState<Throws | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const firstNameError = firstName.trim() ? null : 'Enter a first name.';
  const lastNameError = lastName.trim() ? null : 'Enter a last name.';
  const jerseyError = /^\d{0,3}$/.test(jerseyNumber.trim()) ? null : 'Use up to 3 digits.';

  async function save() {
    if (inFlight.current) return;
    setSubmitted(true);
    setSaveError(null);
    if (firstNameError || lastNameError || jerseyError) return;

    inFlight.current = true;
    try {
      await createPlayer.mutateAsync({
        teamId,
        firstName,
        lastName,
        jerseyNumber,
        primaryPosition: position,
        bats,
        throws,
      });
      router.back();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not save the player.');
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
            <HeaderButton label="Save" bold disabled={createPlayer.isPending} onPress={() => void save()} />
          ),
        }}
      />
      <TextField
        label="First name"
        value={firstName}
        onChangeText={setFirstName}
        error={submitted ? firstNameError : null}
        autoCapitalize="words"
        autoFocus
        returnKeyType="next"
        editable={!createPlayer.isPending}
      />
      <TextField
        label="Last name"
        value={lastName}
        onChangeText={setLastName}
        error={submitted ? lastNameError : null}
        autoCapitalize="words"
        returnKeyType="next"
        editable={!createPlayer.isPending}
      />
      <TextField
        label="Jersey number (optional)"
        value={jerseyNumber}
        onChangeText={setJerseyNumber}
        error={submitted ? jerseyError : null}
        keyboardType="number-pad"
        maxLength={3}
        editable={!createPlayer.isPending}
      />
      <ChipGroup label="Position" options={POSITIONS} value={position} onChange={setPosition} />
      <ChipGroup label="Bats" options={BATS} value={bats} onChange={setBats} />
      <ChipGroup label="Throws" options={THROWS} value={throws} onChange={setThrows} />
      {saveError ? <ErrorText>{saveError}</ErrorText> : null}
    </FormScreen>
  );
}

/** Adding a player is for league staff and the team's manager; anyone else gets a notice. */
export default function NewPlayerScreen() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const { canManageRoster } = usePermissions();
  if (!canManageRoster(teamId)) {
    return (
      <NoAccess
        title="You can't add players"
        body="Only league staff and the team's manager can add players to this roster."
      />
    );
  }
  return <NewPlayerForm teamId={teamId} />;
}
