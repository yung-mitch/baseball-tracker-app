import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { type TextInput } from 'react-native';

import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ChipGroup,
  ErrorText,
  FormScreen,
  HeaderButton,
  PrimaryButton,
  TextField,
} from '@/components/ui';
import { usePermissions } from '@/lib/permissions';
import {
  BATS,
  PlayerNotRosteredError,
  MAX_JERSEY_DIGITS,
  POSITIONS,
  rosterErrorMessage,
  THROWS,
  validatePlayerInput,
  validateRosterEntry,
  type Bats,
  type Position,
  type Throws,
} from '@/lib/roster';
import { useCreatePlayer } from '@/lib/roster-api';
import { useGoBackOr } from '@/lib/nav';

/**
 * Creates a player in the league and puts them on this team's current-season roster
 * (`useCreatePlayer`). A player who was created but could not be rostered is reported as such,
 * with the way to roster them, rather than as nothing saved; Save then stays off, because saving
 * again would create the same player twice. (The new-game flow reuses this screen.)
 */
function NewPlayerForm({ teamId }: { teamId: string }) {
  const goBack = useGoBackOr(`/rosters/team/${teamId}` as Href);
  const createPlayer = useCreatePlayer();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [jerseyNumber, setJerseyNumber] = useState('');
  const [position, setPosition] = useState<Position | null>(null);
  const [bats, setBats] = useState<Bats | null>(null);
  const [throws, setThrows] = useState<Throws | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // The player exists but is not on the roster (PlayerNotRosteredError): never save again.
  const [halfSaved, setHalfSaved] = useState(false);
  const inFlight = useRef(false);
  const firstNameRef = useRef<TextInput>(null);
  // The last player added with "Save and add another", confirmed above the emptied form (D-140).
  const [added, setAdded] = useState<string | null>(null);
  const locked = createPlayer.isPending || halfSaved;

  const playerErrors = validatePlayerInput({ firstName, lastName }).errors ?? {};
  const entryErrors = validateRosterEntry({ jerseyNumber }).errors ?? {};

  async function save(addAnother = false) {
    if (inFlight.current || halfSaved) return;
    setSubmitted(true);
    setSaveError(null);
    if (Object.keys(playerErrors).length > 0 || Object.keys(entryErrors).length > 0) return;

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
      if (addAnother) {
        setAdded(`${firstName.trim()} ${lastName.trim()}`);
        setFirstName('');
        setLastName('');
        setJerseyNumber('');
        setPosition(null);
        setBats(null);
        setThrows(null);
        setSubmitted(false);
        firstNameRef.current?.focus();
      } else {
        goBack();
      }
    } catch (e) {
      if (e instanceof PlayerNotRosteredError) setHalfSaved(true);
      setSaveError(rosterErrorMessage(e, 'Could not save the player.'));
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <FormScreen>
      <Stack.Screen
        options={{
          headerLeft: () => <HeaderButton label={halfSaved ? "Close" : "Cancel"} onPress={() => goBack()} />,
          headerRight: () => (
            <HeaderButton label="Save" bold disabled={locked} onPress={() => void save()} />
          ),
        }}
      />
      {added ? (
        <ThemedText type="small" themeColor="onSurfaceVariant" accessibilityLiveRegion="polite">
          Added {added}. Enter the next player.
        </ThemedText>
      ) : null}
      <TextField
        ref={firstNameRef}
        label="First name"
        value={firstName}
        onChangeText={setFirstName}
        error={submitted ? playerErrors.firstName : null}
        autoCapitalize="words"
        autoFocus
        returnKeyType="next"
        editable={!locked}
      />
      <TextField
        label="Last name"
        value={lastName}
        onChangeText={setLastName}
        error={submitted ? playerErrors.lastName : null}
        autoCapitalize="words"
        returnKeyType="next"
        editable={!locked}
      />
      <TextField
        label="Jersey number (optional)"
        value={jerseyNumber}
        onChangeText={setJerseyNumber}
        error={submitted ? entryErrors.jerseyNumber : null}
        keyboardType="number-pad"
        maxLength={MAX_JERSEY_DIGITS}
        editable={!locked}
      />
      <ChipGroup label="Position" options={POSITIONS} value={position} onChange={setPosition} />
      <ChipGroup label="Bats" options={BATS} value={bats} onChange={setBats} />
      <ChipGroup label="Throws" options={THROWS} value={throws} onChange={setThrows} />
      {saveError ? <ErrorText>{saveError}</ErrorText> : null}
      {/* Save (in the header) closes the form; this one empties it for the next player. */}
      <PrimaryButton
        label="Save and add another"
        disabled={locked}
        loading={createPlayer.isPending}
        onPress={() => void save(true)}
      />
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
        body="Only owners can add players to this roster."
      />
    );
  }
  return <NewPlayerForm teamId={teamId} />;
}
