import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Share, StyleSheet, View } from 'react-native';

import { Card, Pill, PillRow, SectionTitle } from '@/components/league/settings-ui';
import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ChipGroup,
  ErrorText,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { Fonts, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useSession } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import {
  canRevokeInvite,
  DEFAULT_EXPIRY_DAYS,
  expiryInterval,
  INVITE_EXPIRY_DAYS,
  inviteExpiryText,
  inviteScopeChoices,
  inviteScopeKey,
  inviteScopeLabel,
  inviteShareMessage,
  inviteStatus,
  inviteUsesText,
  issuableRoles,
  parseMaxUses,
  type InviteRow,
} from '@/lib/invites';
import { useCreateInvite, useInvites, useRevokeInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { adminErrorMessage, roleLabel, settingsSections } from '@/lib/league-settings';
import type { Caller } from '@/lib/members';
import { usePermissions } from '@/lib/permissions';
import { useTeams } from '@/lib/roster-api';

const dayLabel = (d: number) => `${d} ${d === 1 ? 'day' : 'days'}`;
export const COPY_FAILED_TEXT = "Couldn't copy. Long-press the code to select it.";
const EXPIRY_LABELS = INVITE_EXPIRY_DAYS.map(dayLabel);

export default function InvitesScreen() {
  const theme = useTheme();
  const { activeLeague, isSuperAdmin } = useLeague();
  const userId = useSession().session?.user.id ?? null;
  const perms = usePermissions();
  const invites = useInvites();
  const teams = useTeams();
  const createInvite = useCreateInvite();
  const revokeInvite = useRevokeInvite();
  // Read once per visit: statuses are as of opening the screen (pull the list again to update).
  const [now] = useState(() => new Date());

  const [formOpen, setFormOpen] = useState(false);
  const [scopeKey, setScopeKey] = useState<string | null>(null);
  const [chosenRole, setChosenRole] = useState<string | null>(null);
  const [maxUses, setMaxUses] = useState('1');
  const [expiry, setExpiry] = useState<string | null>(dayLabel(DEFAULT_EXPIRY_DAYS));
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  if (!activeLeague || !userId || !settingsSections(perms, activeLeague).invites) {
    return (
      <NoAccess
        title="You can't manage invites"
        body="Only league staff and team managers can manage invites."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }

  const caller: Caller = { userId, isSuperAdmin, league: activeLeague };
  const leagueName = activeLeague.name;
  // Until the league's teams load, a manager can still pick their own teams.
  const scopes = inviteScopeChoices(perms, teams.data ?? activeLeague.teams);
  // Teams can share a name, so the choice is matched by kind and team id, never by label.
  const scope = scopes.find((s) => inviteScopeKey(s) === scopeKey) ?? scopes[0] ?? null;
  const roles = scope ? issuableRoles(perms, scope) : [];
  const roleLabels = roles.map((r) => roleLabel(r));
  const role = chosenRole === null ? undefined : roles[roleLabels.indexOf(chosenRole)];

  async function onCreate() {
    if (!scope) {
      setFormError("You can't create invites in this league.");
      return;
    }
    if (!role) {
      setFormError('Choose a role.');
      return;
    }
    const uses = parseMaxUses(maxUses);
    if ('error' in uses) {
      setFormError(uses.error);
      return;
    }
    const days = INVITE_EXPIRY_DAYS[EXPIRY_LABELS.indexOf(expiry ?? '')] ?? DEFAULT_EXPIRY_DAYS;
    setFormError(null);
    try {
      const invite = await createInvite.mutateAsync({
        teamId: scope.kind === 'team' ? scope.teamId : null,
        role,
        maxUses: uses.value,
        expiresIn: expiryInterval(days),
      });
      setCreated(invite.code);
      setCopied(false);
      setCopyError(null);
      setShareError(null);
      setFormOpen(false);
      setChosenRole(null);
      setMaxUses('1');
    } catch (e) {
      setFormError(adminErrorMessage(e, 'Could not create the invite.'));
    }
  }

  async function onCopy(code: string) {
    setCopyError(null);
    try {
      await Clipboard.setStringAsync(code);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError(COPY_FAILED_TEXT);
    }
  }

  async function onShare(code: string) {
    setShareError(null);
    try {
      await Share.share({ message: inviteShareMessage(leagueName, code) });
    } catch (e) {
      setShareError(e instanceof Error ? e.message : 'Could not share the code.');
    }
  }

  function onRevoke(invite: InviteRow) {
    confirmDestructive(
      {
        title: 'Revoke invite?',
        message: `Code ${invite.code} will stop working. People who already joined keep their roles.`,
        confirmLabel: 'Revoke',
      },
      () => revokeInvite.mutate(invite.id)
    );
  }

  let list;
  if (invites.isPending) {
    list = <LoadingState />;
  } else if (invites.isError) {
    list = (
      <ListError
        message={adminErrorMessage(invites.error, 'Could not load the invites.')}
        onRetry={() => void invites.refetch()}
      />
    );
  } else if (invites.data.length === 0) {
    list = <ThemedText themeColor="textSecondary">No invites yet.</ThemedText>;
  } else {
    list = invites.data.map((invite) => {
      const status = inviteStatus(invite, now);
      const revocable = status === 'active' && canRevokeInvite(caller, invite);
      return (
        <Card key={invite.id}>
          <ThemedText style={styles.listCode} selectable>
            {invite.code}
          </ThemedText>
          <PillRow>
            <Pill label={status} tone={status === 'active' ? 'good' : 'muted'} />
            <Pill label={inviteScopeLabel(invite)} />
            <Pill label={roleLabel(invite.role)} />
          </PillRow>
          <ThemedText type="small" themeColor="textSecondary">
            {[
              inviteUsesText(invite),
              status === 'active' ? inviteExpiryText(invite, now) : null,
              invite.created_by_name ? `Created by ${invite.created_by_name}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </ThemedText>
          {revocable ? (
            <SecondaryButton
              label="Revoke"
              accessibilityLabel={`Revoke ${invite.code}`}
              destructive
              disabled={revokeInvite.isPending}
              onPress={() => onRevoke(invite)}
            />
          ) : null}
        </Card>
      );
    });
  }

  return (
    <KeyboardAvoidingView
      style={[styles.flex, { backgroundColor: theme.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.flex}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.content}>
        {created ? (
          <Card>
            <ThemedText type="smallBold">New invite code</ThemedText>
            <ThemedText style={styles.bigCode} selectable accessibilityLabel={`Invite code ${created}`}>
              {created}
            </ThemedText>
            <View style={styles.buttons}>
              <View style={styles.flex}>
                <SecondaryButton label={copied ? 'Copied' : 'Copy'} onPress={() => void onCopy(created)} />
              </View>
              <View style={styles.flex}>
                <SecondaryButton label="Share" onPress={() => void onShare(created)} />
              </View>
            </View>
            {copyError ? <ErrorText>{copyError}</ErrorText> : null}
            {shareError ? <ErrorText>{shareError}</ErrorText> : null}
            <SecondaryButton label="Done" onPress={() => setCreated(null)} />
          </Card>
        ) : null}

        {formOpen ? (
          <Card>
            <ThemedText type="subtitle">New invite</ThemedText>
            <ChipGroup
              label="Scope"
              options={scopes.map(inviteScopeKey)}
              formatLabel={(key) => scopes.find((s) => inviteScopeKey(s) === key)?.label ?? key}
              value={scope ? inviteScopeKey(scope) : null}
              allowClear={false}
              onChange={(key) => {
                setScopeKey(key);
                setFormError(null);
              }}
            />
            {teams.isError ? <ErrorText>Could not load the teams.</ErrorText> : null}
            <ChipGroup
              label="Role"
              options={roleLabels}
              value={role ? roleLabel(role) : null}
              allowClear={false}
              onChange={setChosenRole}
            />
            <TextField
              label="Max uses"
              value={maxUses}
              onChangeText={setMaxUses}
              keyboardType="number-pad"
              maxLength={3}
            />
            <ChipGroup
              label="Expires in"
              options={EXPIRY_LABELS}
              value={expiry}
              allowClear={false}
              onChange={setExpiry}
            />
            {formError ? <ErrorText>{formError}</ErrorText> : null}
            <PrimaryButton
              label="Create invite"
              loading={createInvite.isPending}
              onPress={() => void onCreate()}
            />
            <SecondaryButton label="Cancel" onPress={() => setFormOpen(false)} />
          </Card>
        ) : (
          <PrimaryButton
            label="New invite"
            onPress={() => {
              setFormOpen(true);
              setFormError(null);
            }}
          />
        )}

        {revokeInvite.isError ? (
          <ErrorText>{adminErrorMessage(revokeInvite.error, 'Could not revoke the invite.')}</ErrorText>
        ) : null}
        <SectionTitle>Invites</SectionTitle>
        {list}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.three,
    gap: Spacing.three,
  },
  flex: { flex: 1 },
  buttons: { flexDirection: 'row', gap: Spacing.two },
  bigCode: {
    fontFamily: Fonts?.mono,
    fontSize: 40,
    lineHeight: 48,
    fontWeight: '700',
    letterSpacing: 4,
    textAlign: 'center',
  },
  listCode: { fontFamily: Fonts?.mono, fontSize: 18, fontWeight: '600', letterSpacing: 2 },
});
