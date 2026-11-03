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
  canRevokeOrgInvite,
  DEFAULT_EXPIRY_DAYS,
  expiryInterval,
  INVITE_EXPIRY_DAYS,
  inviteErrorMessage,
  inviteShareMessage,
  issuableOrgRoles,
  parseMaxUses,
  type InviteRow,
} from '@/lib/invites';
import { useLeague } from '@/lib/league-context';
import { adminErrorMessage } from '@/lib/league-settings';
import { organizationRoleLabel } from '@/lib/league-switcher';
import { useCreateOrgInvite, useOrgInvites, useRevokeOrgInvite } from '@/lib/organization-api';
import { usePermissions } from '@/lib/permissions';

const dayLabel = (d: number) => `${d} ${d === 1 ? 'day' : 'days'}`;
const EXPIRY_LABELS = INVITE_EXPIRY_DAYS.map(dayLabel);

/**
 * Organization invites by the G9 ladder: an owner may invite owners, admins and viewers, an admin
 * admins and viewers. Invites to a league or team are made in that league's Settings, where an
 * organization owner or admin acts as commissioner or league admin.
 */
export default function OrganizationInvitesScreen() {
  const { activeOrganization } = useLeague();
  const userId = useSession().session?.user.id ?? null;
  const perms = usePermissions();
  const invites = useOrgInvites();
  const createInvite = useCreateOrgInvite();
  const revokeInvite = useRevokeOrgInvite();
  // Read once per visit: statuses are as of opening the screen (pull the list again to update).
  const [now] = useState(() => new Date());

  const [formOpen, setFormOpen] = useState(false);
  const [chosenRole, setChosenRole] = useState<string | null>(null);
  const [maxUses, setMaxUses] = useState('1');
  const [expiry, setExpiry] = useState<string | null>(dayLabel(DEFAULT_EXPIRY_DAYS));
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  if (!activeOrganization || !userId || !perms.canManageOrgMembers) {
    return (
      <NoAccess
        title="You can't manage organization invites"
        body="Only an organization's owners and admins can invite people to it."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }

  const roles = issuableOrgRoles(perms);
  const roleLabels = roles.map(organizationRoleLabel);
  const role = chosenRole === null ? undefined : roles[roleLabels.indexOf(chosenRole)];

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
    const days = INVITE_EXPIRY_DAYS[EXPIRY_LABELS.indexOf(expiry ?? '')] ?? DEFAULT_EXPIRY_DAYS;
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
      setMaxUses('1');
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
        canRevoke={canRevokeOrgInvite(perms, userId, invite)}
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
          shareMessage={inviteShareMessage(activeOrganization.name, created)}
          onDone={() => setCreated(null)}
        />
      ) : null}

      {formOpen ? (
        <Card>
          <ThemedText type="subtitle">New organization invite</ThemedText>
          <ChipGroup
            label="Role"
            options={roleLabels}
            value={role ? organizationRoleLabel(role) : null}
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
    </FormScreen>
  );
}
