import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';

import { Card, SectionTitle } from '@/components/league/settings-ui';
import { ThemedText } from '@/components/themed-text';
import {
  SelectField,
  ErrorText,
  FormScreen,
  ListError,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { useAppearance } from '@/hooks/use-theme';
import { useSignOut } from '@/hooks/use-sign-out';
import type { AppearanceChoice } from '@/lib/appearance';
import { useMyProfile, useSetMyTeam, useUpdateMyProfile } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import {
  adminErrorMessage,
  MAX_DISPLAY_NAME_LENGTH,
  membershipRoleSummary,
  NO_SETTINGS_SECTIONS,
  settingsSections,
  validateDisplayName,
} from '@/lib/league-settings';
import { resolveMyTeamId } from '@/lib/memberships';
import { usePermissions } from '@/lib/permissions';
import { useTeams } from '@/lib/roster-api';

const APPEARANCE_OPTIONS: readonly AppearanceChoice[] = ['system', 'standard', 'dark', 'highContrast'];
const APPEARANCE_LABELS: Record<AppearanceChoice, string> = {
  system: 'Match device',
  standard: 'Standard',
  dark: 'Dark',
  highContrast: 'High contrast',
};

/** The "My team" chip that clears the default team. */
const NO_TEAM = 'none';

export default function SettingsScreen() {
  const router = useRouter();
  const { activeLeague, isSuperAdmin } = useLeague();
  const perms = usePermissions();
  const { signOut, signingOut, error: signOutError } = useSignOut();

  const profile = useMyProfile();
  const updateProfile = useUpdateMyProfile();
  // null until the user edits the field; until then it shows the saved name.
  const [draftName, setDraftName] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const displayName = draftName ?? profile.data?.displayName ?? '';

  const { choice: appearance, setChoice: setAppearance } = useAppearance();

  const sections = activeLeague ? settingsSections(perms) : NO_SETTINGS_SECTIONS;

  const teams = useTeams();
  const setMyTeam = useSetMyTeam();
  // A soft-deleted default team resolves to none.
  const myTeamId = teams.data ? resolveMyTeamId(perms.myTeamId, teams.data) : null;

  async function onSaveName() {
    const invalid = validateDisplayName(displayName);
    if (invalid) {
      setNameError(invalid);
      return;
    }
    setNameError(null);
    try {
      await updateProfile.mutateAsync(displayName);
      setDraftName(null);
      setNameSaved(true);
    } catch (e) {
      setNameError(adminErrorMessage(e, 'Could not save your name.'));
    }
  }

  const push = (path: string) => router.push(path as Href);

  return (
    <FormScreen>
      <SectionTitle>Appearance</SectionTitle>
      <SelectField
        label="Appearance"
        options={APPEARANCE_OPTIONS}
        formatLabel={(c) => APPEARANCE_LABELS[c]}
        value={appearance}
        allowClear={false}
        onChange={(c) => c && setAppearance(c)}
      />
      <ThemedText type="small" themeColor="onSurfaceVariant">
        Saved on this device only.
      </ThemedText>

      <SectionTitle>Profile</SectionTitle>
      <TextField
        label="Display name"
        value={displayName}
        onChangeText={(text) => {
          setDraftName(text);
          setNameSaved(false);
        }}
        autoCapitalize="words"
        autoComplete="name"
        maxLength={MAX_DISPLAY_NAME_LENGTH}
        error={nameError}
      />
      {profile.isError ? (
        <ListError
          message="Could not load your profile."
          onRetry={() => void profile.refetch()}
        />
      ) : null}
      <SecondaryButton
        label="Save name"
        onPress={() => void onSaveName()}
        loading={updateProfile.isPending}
        disabled={draftName === null}
      />
      {nameSaved ? (
        <ThemedText type="small" themeColor="onSurfaceVariant" accessibilityLiveRegion="polite">
          Name saved.
        </ThemedText>
      ) : null}

      <SectionTitle>League</SectionTitle>
      {activeLeague ? (
        <Card>
          <ThemedText type="headlineMd">{activeLeague.name}</ThemedText>
          <ThemedText type="labelSm" themeColor="onSurfaceVariant">
            {membershipRoleSummary(activeLeague, isSuperAdmin)}
          </ThemedText>
        </Card>
      ) : null}

      {activeLeague ? (
        <>
          <SelectField
            label="My team"
            options={[NO_TEAM, ...(teams.data ?? []).map((t) => t.id)]}
            formatLabel={(id) => (id === NO_TEAM ? 'None' : (teams.data ?? []).find((t) => t.id === id)?.name ?? id)}
            value={myTeamId ?? NO_TEAM}
            allowClear={false}
            onChange={(id) => setMyTeam.mutate(id === null || id === NO_TEAM ? null : id)}
          />
          <ThemedText type="small" themeColor="onSurfaceVariant">
            Your team is the default when you start a game or open the rosters.
          </ThemedText>
          {teams.isError ? <ErrorText>Could not load the teams.</ErrorText> : null}
          {setMyTeam.isError ? (
            <ErrorText>{adminErrorMessage(setMyTeam.error, 'Could not save your team.')}</ErrorText>
          ) : null}
        </>
      ) : null}

      {sections.league ? (
        <SecondaryButton label="League settings" onPress={() => push('/settings/league')} />
      ) : null}
      {sections.seasons ? (
        <SecondaryButton label="Seasons" onPress={() => push('/settings/seasons')} />
      ) : null}
      {sections.rules ? (
        <SecondaryButton label="Rules" onPress={() => push('/settings/rules')} />
      ) : null}
      {sections.members ? (
        <SecondaryButton label="Members" onPress={() => push('/settings/members')} />
      ) : null}
      {sections.invites ? (
        <SecondaryButton label="Invites" onPress={() => push('/settings/invites')} />
      ) : null}

      <SecondaryButton label="Join another league" onPress={() => push('/league/join')} />
      <SecondaryButton label="Create a league" onPress={() => push('/league/create')} />

      <SectionTitle>Account</SectionTitle>
      {signOutError ? <ErrorText>{signOutError}</ErrorText> : null}
      <PrimaryButton label="Sign out" loading={signingOut} onPress={signOut} />
    </FormScreen>
  );
}
