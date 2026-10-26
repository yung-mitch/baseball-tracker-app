import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Card, Pill, SectionTitle } from '@/components/league/settings-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ErrorText,
  FormScreen,
  ListError,
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useSignOut } from '@/hooks/use-sign-out';
import { useTheme } from '@/hooks/use-theme';
import { useMyProfile, useUpdateMyProfile } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import {
  adminErrorMessage,
  MAX_DISPLAY_NAME_LENGTH,
  membershipRoleSummary,
  NO_SETTINGS_SECTIONS,
  settingsSections,
  validateDisplayName,
} from '@/lib/league-settings';
import { usePermissions } from '@/lib/permissions';

export default function SettingsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { memberships, activeLeague, isSuperAdmin, setActiveLeague } = useLeague();
  const perms = usePermissions();
  const { signOut, signingOut, error: signOutError } = useSignOut();

  const profile = useMyProfile();
  const updateProfile = useUpdateMyProfile();
  // null until the user edits the field; until then it shows the saved name.
  const [draftName, setDraftName] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const displayName = draftName ?? profile.data?.displayName ?? '';

  const sections = activeLeague ? settingsSections(perms, activeLeague) : NO_SETTINGS_SECTIONS;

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
        <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
          Name saved.
        </ThemedText>
      ) : null}

      <SectionTitle>League</SectionTitle>
      {activeLeague ? (
        <Card>
          <ThemedText type="subtitle">{activeLeague.name}</ThemedText>
          <ThemedText themeColor="textSecondary">
            {membershipRoleSummary(activeLeague, isSuperAdmin)}
          </ThemedText>
        </Card>
      ) : null}

      {memberships.length > 1 ? (
        <View style={styles.switcher} accessibilityRole="radiogroup" accessibilityLabel="Switch league">
          <ThemedText type="smallBold">Switch league</ThemedText>
          {memberships.map((league) => {
            const selected = league.id === activeLeague?.id;
            const roles = membershipRoleSummary(league, isSuperAdmin);
            return (
              <Pressable
                key={league.id}
                accessibilityRole="radio"
                accessibilityLabel={`${league.name}, ${roles}`}
                accessibilityState={{ selected }}
                onPress={() => void setActiveLeague(league.id)}
                style={({ pressed }) => [
                  styles.leagueRow,
                  { backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement },
                  pressed && styles.pressed,
                ]}>
                <View style={styles.flex}>
                  <ThemedText style={styles.bold}>{league.name}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {roles}
                  </ThemedText>
                </View>
                {selected ? <Pill label="Active" tone="good" /> : null}
              </Pressable>
            );
          })}
        </View>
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
      {sections.account ? (
        <SecondaryButton label="League account" onPress={() => push('/settings/account')} />
      ) : null}

      <SecondaryButton label="Join another league" onPress={() => push('/league/join')} />
      <SecondaryButton label="Create a league" onPress={() => push('/league/create')} />

      <SectionTitle>Account</SectionTitle>
      {signOutError ? <ErrorText>{signOutError}</ErrorText> : null}
      <PrimaryButton label="Sign out" loading={signingOut} onPress={signOut} />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bold: { fontWeight: '600' },
  switcher: { gap: Spacing.two },
  leagueRow: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  pressed: { opacity: 0.6 },
});
