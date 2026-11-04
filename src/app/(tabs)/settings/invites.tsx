import { useState } from 'react';

import { InviteCard, NewInviteCodeCard } from '@/components/league/invite-ui';
import { Card, SectionTitle } from '@/components/league/settings-ui';
import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ChipGroup,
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
  inviteShareMessage,
  parseMaxUses,
  type InviteRow,
} from '@/lib/invites';
import { useCreateInvite, useInvites, useRevokeInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { adminErrorMessage, roleLabel, settingsSections } from '@/lib/league-settings';
import type { Caller } from '@/lib/members';
import { usePermissions } from '@/lib/permissions';

export { COPY_FAILED_TEXT } from '@/components/league/invite-ui';

const dayLabel = (d: number) => `${d} ${d === 1 ? 'day' : 'days'}`;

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
      {created ? (
        <NewInviteCodeCard
          key={created}
          code={created}
          shareMessage={inviteShareMessage(leagueName, created)}
          onDone={() => setCreated(null)}
        />
      ) : null}

      {formOpen ? (
        <Card>
          <ThemedText type="subtitle">New invite</ThemedText>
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
    </FormScreen>
  );
}
