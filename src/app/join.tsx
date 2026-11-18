import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, type PropsWithChildren } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { ErrorText, FormScreen, LoadingState, PrimaryButton, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useJoinLeague } from '@/hooks/use-join-league';
import { useSession } from '@/lib/auth';
import { useInvitePreview } from '@/lib/league-api';
import { normalizeInviteCode } from '@/lib/league-onboarding';
import { roleLabel } from '@/lib/league-settings';
import { clearPendingInvite, savePendingInvite } from '@/lib/pending-invite';

/** Shown when the link's invite is unknown, revoked, expired or used up. */
export const INVITE_CLOSED_MESSAGE =
  'This invite link has expired, was revoked or was already used. Ask whoever invited you for a new one.';

/**
 * `/join?code=CODE`: where invite emails and QR codes land (D-143). Open to everyone, signed in or
 * not, so it sits outside the route gate.
 *
 * Signed out: says what the invite is for and keeps the code on this device while the person
 * creates an account or signs in (the root layout brings them back here afterwards). Signed in:
 * one tap joins, and the league opens. Either way the code is shown, so it can be typed in later.
 */
export default function JoinScreen() {
  const params = useLocalSearchParams<{ code?: string }>();
  const code = normalizeInviteCode(typeof params.code === 'string' ? params.code : '');
  const router = useRouter();
  const { session, loading } = useSession();
  const preview = useInvitePreview(code || null);
  const { join, error, submitting, retrying } = useJoinLeague();

  // Kept while signed out, for after sign-up or sign-in. Once signed in and back here, the code
  // is in the address, so the kept copy goes (the root layout never brings them back twice).
  const signedIn = !!session;
  useEffect(() => {
    if (!code || loading) return;
    void (signedIn ? clearPendingInvite() : savePendingInvite(code));
  }, [code, loading, signedIn]);

  if (!code) {
    return (
      <Shell>
        <ThemedText type="title">Join a league</ThemedText>
        <ThemedText themeColor="onSurfaceVariant">This link has no invite code in it.</ThemedText>
        <PrimaryButton
          label={session ? 'Enter a code' : 'Sign in'}
          onPress={() => router.replace((session ? '/league/join' : '/sign-in') as Href)}
        />
      </Shell>
    );
  }

  if (loading || preview.isPending) {
    return (
      <Shell>
        <LoadingState />
      </Shell>
    );
  }

  const leave = async () => {
    await clearPendingInvite();
    router.replace('/' as Href);
  };

  // A preview that failed to load (offline) still lets a signed-in person try the code.
  const open = preview.isError || preview.data !== null;
  const details = preview.data;
  const heading = details ? `Join ${details.leagueName}` : "You're invited";
  const what = details
    ? `You've been invited to join ${details.leagueName} on MLLB as ${roleLabel(details.role).toLowerCase()}.`
    : 'You have been invited to join a league on MLLB.';

  if (!open) {
    return (
      <Shell>
        <ThemedText type="title">Invite closed</ThemedText>
        <ErrorText>{INVITE_CLOSED_MESSAGE}</ErrorText>
        <PrimaryButton label={session ? 'Continue' : 'Sign in'} onPress={() => void leave()} />
      </Shell>
    );
  }

  if (!session) {
    return (
      <Shell>
        <ThemedText type="title">{heading}</ThemedText>
        <ThemedText themeColor="onSurfaceVariant">{what}</ThemedText>
        <ThemedText themeColor="onSurfaceVariant">
          {details?.forEmail
            ? 'Create an account or sign in with the email address this invite was sent to. You will join the league straight after.'
            : 'Create an account or sign in. You will join the league straight after.'}
        </ThemedText>
        <PrimaryButton label="Create an account" onPress={() => router.push('/sign-up' as Href)} />
        <SecondaryButton label="I already have an account" onPress={() => router.push('/sign-in' as Href)} />
        <ThemedText type="small" themeColor="onSurfaceVariant" selectable>
          Invite code: {code}
        </ThemedText>
      </Shell>
    );
  }

  return (
    <Shell>
      <ThemedText type="title">{heading}</ThemedText>
      <ThemedText themeColor="onSurfaceVariant">{what}</ThemedText>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton
        label={retrying ? 'Try again' : 'Join league'}
        loading={submitting}
        onPress={async () => {
          if (await join(code)) {
            await clearPendingInvite();
            router.replace('/home' as Href);
          }
        }}
      />
      <SecondaryButton label="Not now" disabled={submitting} onPress={() => void leave()} />
    </Shell>
  );
}

function Shell({ children }: PropsWithChildren) {
  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.safeArea}>
        <FormScreen>{children}</FormScreen>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center' },
  safeArea: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.sm,
  },
});
