import { useState } from 'react';

import { InviteCard, NewInviteCodeCard } from '@/components/league/invite-ui';
import { Card, SectionTitle } from '@/components/league/settings-ui';
import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  SelectField,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { useSession } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import {
  canRevokeInvite,
  DEFAULT_EXPIRY_DAYS,
  DEFAULT_MAX_USES,
  expiryInterval,
  INVITE_EXPIRY_DAYS,
  inviteErrorMessage,
  parseMaxUses,
  type InviteRow,
} from '@/lib/invites';
import {
  emailInvitesEnabled,
  inviteLinkShareMessage,
  joinUrl,
  MAX_INVITE_EMAILS,
  parseEmailList,
  UNAVAILABLE_EMAIL_INVITES_TEXT,
} from '@/lib/invite-links';
import {
  useCreateInvite,
  useInvites,
  useRevokeInvite,
  useSendInviteEmails,
  type EmailSendResult,
} from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { adminErrorMessage, roleLabel, settingsSections } from '@/lib/league-settings';
import type { Caller } from '@/lib/members';
import type { LeagueRole } from '@/lib/memberships';
import { usePermissions } from '@/lib/permissions';

export { COPY_FAILED_TEXT } from '@/components/league/invite-ui';

const dayLabel = (d: number) => `${d} ${d === 1 ? 'day' : 'days'}`;

/**
 * Invite by email (D-143): addresses typed or pasted (up to 20), one role, Send. Each address gets
 * a single-use link that works only for it; whoever has no account yet creates one from the link.
 * The outcome per address is listed; a failed send leaves no invite behind. Until the build
 * switches email invites on (`emailInvitesEnabled`, D-149) the card says so and nothing in it works.
 */
function EmailInviteCard({ roles }: { roles: readonly LeagueRole[] }) {
  const send = useSendInviteEmails();
  const enabled = emailInvitesEnabled();
  const [text, setText] = useState('');
  const [chosenRole, setChosenRole] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<EmailSendResult[] | null>(null);
  const roleLabels = roles.map((r) => roleLabel(r));
  const role = roles.length === 1 ? roles[0] : chosenRole === null ? undefined : roles[roleLabels.indexOf(chosenRole)];

  async function onSend() {
    if (!enabled) return;
    const { emails, invalid } = parseEmailList(text);
    if (invalid.length > 0) {
      setError(`Not an email address: ${invalid.join(', ')}`);
      return;
    }
    if (emails.length === 0) {
      setError('Enter at least one email address.');
      return;
    }
    if (emails.length > MAX_INVITE_EMAILS) {
      setError(`Send to at most ${MAX_INVITE_EMAILS} addresses at a time.`);
      return;
    }
    if (!role) {
      setError('Choose a role.');
      return;
    }
    setError(null);
    setResults(null);
    try {
      const sent = await send.mutateAsync({ role, emails });
      setResults(sent);
      // Keep only what failed in the box, so it can be sent again.
      setText(sent.filter((r) => r.status === 'failed').map((r) => r.email).join(', '));
    } catch (e) {
      setError(inviteErrorMessage(e, 'Could not send the invites.'));
    }
  }

  const sentTo = results?.filter((r) => r.status === 'sent').map((r) => r.email) ?? [];
  const failed = results?.filter((r) => r.status === 'failed').map((r) => r.email) ?? [];
  return (
    <Card>
      <ThemedText type="subtitle">Invite by email</ThemedText>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        Each person gets a link that works only for their address. If they don&apos;t have an account yet, they
        create one from the link.
      </ThemedText>
      {enabled ? null : (
        <ThemedText type="smallBold" themeColor="onSurfaceVariant">
          {UNAVAILABLE_EMAIL_INVITES_TEXT}
        </ThemedText>
      )}
      <TextField
        label="Email addresses"
        editable={enabled}
        value={text}
        onChangeText={(next) => {
          setText(next);
          setError(null);
        }}
        placeholder="pat@example.com, sam@example.com"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        multiline
      />
      {roles.length > 1 ? (
        <SelectField
          label="Role for these invites"
          options={roleLabels}
          value={role ? roleLabel(role) : null}
          onChange={setChosenRole}
          disabled={!enabled}
        />
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {sentTo.length > 0 ? (
        <ThemedText type="small" accessibilityLiveRegion="polite">
          Sent to {sentTo.join(', ')}.
        </ThemedText>
      ) : null}
      {failed.length > 0 ? (
        <ErrorText>Couldn&apos;t send to {failed.join(', ')}. Check the addresses and try again.</ErrorText>
      ) : null}
      <PrimaryButton label="Send invites" disabled={!enabled} loading={send.isPending} onPress={() => void onSend()} />
    </Card>
  );
}

/**
 * Invites to the active league. A member invites at their own level or below (D-87): an owner
 * offers Owner, Scorer and Viewer, a scorer offers Scorer and Viewer, a viewer offers Viewer.
 * The roles offered are exactly `Permissions.issuableRoles`.
 */
export default function InvitesScreen() {
  const { activeLeague, isSuperAdmin } = useLeague();
  const userId = useSession().session?.user.id ?? null;
  const perms = usePermissions();
  const invites = useInvites();
  const createInvite = useCreateInvite();
  const revokeInvite = useRevokeInvite();
  // Read once per visit: statuses are as of opening the screen (pull the list again to update).
  const [now] = useState(() => new Date());

  const [formOpen, setFormOpen] = useState(false);
  const [chosenRole, setChosenRole] = useState<string | null>(null);
  const [maxUses, setMaxUses] = useState(String(DEFAULT_MAX_USES));
  const [expiry, setExpiry] = useState<string | null>(dayLabel(DEFAULT_EXPIRY_DAYS));
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  if (!activeLeague || !userId || !settingsSections(perms).invites) {
    return (
      <NoAccess
        title="You can't manage invites"
        body="Only members of the league can create invites."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }

  const caller: Caller = { userId, isSuperAdmin, league: activeLeague };
  const leagueName = activeLeague.name;
  const roles = perms.issuableRoles;
  const roleLabels = roles.map((r) => roleLabel(r));
  // A single issuable role (a viewer's) is the choice.
  const role =
    roles.length === 1 ? roles[0] : chosenRole === null ? undefined : roles[roleLabels.indexOf(chosenRole)];
  const expiryLabels = INVITE_EXPIRY_DAYS.map(dayLabel);

  async function onCreate() {
    if (!role) {
      setFormError('Choose a role.');
      return;
    }
    const uses = parseMaxUses(maxUses);
    if ('error' in uses) {
      setFormError(uses.error);
      return;
    }
    const days = INVITE_EXPIRY_DAYS[expiryLabels.indexOf(expiry ?? '')] ?? DEFAULT_EXPIRY_DAYS;
    setFormError(null);
    try {
      const invite = await createInvite.mutateAsync({
        role,
        maxUses: uses.value,
        expiresIn: expiryInterval(days),
      });
      setCreated(invite.code);
      setFormOpen(false);
      setChosenRole(null);
      setMaxUses(String(DEFAULT_MAX_USES));
    } catch (e) {
      setFormError(inviteErrorMessage(e, 'Could not create the invite.'));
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
    list = <ThemedText themeColor="onSurfaceVariant">No invites yet.</ThemedText>;
  } else {
    list = invites.data.map((invite) => (
      <InviteCard
        key={invite.id}
        invite={invite}
        now={now}
        canRevoke={canRevokeInvite(caller, invite)}
        revoking={revokeInvite.isPending}
        onRevoke={onRevoke}
      />
    ));
  }

  return (
    <FormScreen>
      <EmailInviteCard roles={roles} />
      {created ? (
        <NewInviteCodeCard
          key={created}
          code={created}
          shareMessage={inviteLinkShareMessage(leagueName, created, joinUrl(created))}
          onDone={() => setCreated(null)}
        />
      ) : null}

      {formOpen ? (
        <Card>
          <ThemedText type="subtitle">New invite link</ThemedText>
          <ThemedText type="small" themeColor="onSurfaceVariant">
            A code with a link and a QR code. Anyone who has it can join, up to the number of uses.
          </ThemedText>
          <SelectField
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
          <SelectField
            label="Expires in"
            options={expiryLabels}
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
        <SecondaryButton
          label="New invite link or QR code"
          accessibilityLabel="New invite"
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
    </FormScreen>
  );
}
