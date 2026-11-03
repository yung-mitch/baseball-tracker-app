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
  expiryChoices,
  expiryInterval,
  inviteErrorMessage,
  inviteLimits,
  inviteScopeChoices,
  inviteScopeKey,
  inviteShareMessage,
  issuableRoles,
  parseMaxUses,
  teamsWithViewerInvitesOff,
  VIEWER_INVITES_OFF_MESSAGE,
  type InviteRow,
  type InviteTeam,
} from '@/lib/invites';
import { useCreateInvite, useInvites, useRevokeInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { adminErrorMessage, roleLabel, settingsSections } from '@/lib/league-settings';
import type { Caller } from '@/lib/members';
import { usePermissions } from '@/lib/permissions';
import { useTeams } from '@/lib/roster-api';

export { COPY_FAILED_TEXT } from '@/components/league/invite-ui';

const dayLabel = (d: number) => `${d} ${d === 1 ? 'day' : 'days'}`;

/**
 * League and team invites, by the invite ladder (D-75): the scopes and roles offered are exactly
 * what `canInviteTo` allows. A team's admins and viewers may invite viewers to their own team,
 * within caps the form explains, and only while the team's "Viewers can invite viewers" switch is
 * on. Organization invites are on the Organization screen.
 */
export default function InvitesScreen() {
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

  if (!activeLeague || !userId || !settingsSections(perms, activeLeague).invites) {
    return (
      <NoAccess
        title="You can't manage invites"
        body="Only league staff, team managers, and a team's admins and viewers can create invites."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }

  const caller: Caller = { userId, isSuperAdmin, league: activeLeague };
  const leagueName = activeLeague.name;
  const callerTeamRole = (teamId: string) => activeLeague.teams.find((t) => t.id === teamId)?.role ?? null;
  // Until the league's teams load, a manager can still pick their own teams (the viewer tiers
  // wait for the team's switch, which only the loaded team carries).
  const inviteTeams: InviteTeam[] = (teams.data ?? activeLeague.teams).map((t) => ({
    id: t.id,
    name: t.name,
    callerRole: callerTeamRole(t.id),
    viewerInvitesEnabled: 'viewerInvitesEnabled' in t ? t.viewerInvitesEnabled : undefined,
  }));
  const scopes = inviteScopeChoices(perms, inviteTeams);
  const switchedOff = teamsWithViewerInvitesOff(perms, inviteTeams);
  // Teams can share a name, so the choice is matched by kind and team id, never by label.
  const scope = scopes.find((s) => inviteScopeKey(s) === scopeKey) ?? scopes[0] ?? null;
  const roles = scope ? issuableRoles(perms, scope) : [];
  const roleLabels = roles.map((r) => roleLabel(r));
  // A viewer-only scope has one role to offer: it is the choice.
  const role = roles.length === 1 ? roles[0] : chosenRole === null ? undefined : roles[roleLabels.indexOf(chosenRole)];
  const limits = inviteLimits(scope);
  const fixedUses = limits.maxUses === 1;
  const expiryLabels = expiryChoices(limits.maxDays).map(dayLabel);

  async function onCreate() {
    if (!scope) {
      setFormError("You can't create invites in this league.");
      return;
    }
    if (!role) {
      setFormError('Choose a role.');
      return;
    }
    const uses = fixedUses ? { value: 1 } : parseMaxUses(maxUses, limits.maxUses);
    if ('error' in uses) {
      setFormError(uses.error);
      return;
    }
    const days = expiryChoices(limits.maxDays)[expiryLabels.indexOf(expiry ?? '')] ?? DEFAULT_EXPIRY_DAYS;
    setFormError(null);
    try {
      const invite = await createInvite.mutateAsync({
        teamId: scope.kind === 'team' ? scope.teamId : null,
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

      {switchedOff.length > 0 ? (
        <Card>
          <ThemedText type="smallBold">Viewer invites are off</ThemedText>
          {switchedOff.map((t) => (
            <ThemedText key={t.id} type="small" themeColor="onSurfaceVariant">
              {t.name}: {VIEWER_INVITES_OFF_MESSAGE} Ask the team&apos;s manager to turn them on.
            </ThemedText>
          ))}
        </Card>
      ) : null}

      {scopes.length === 0 ? (
        teams.isPending && switchedOff.length === 0 ? (
          <LoadingState />
        ) : (
          <ThemedText themeColor="onSurfaceVariant">You can&apos;t create invites right now.</ThemedText>
        )
      ) : formOpen ? (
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
          {limits.note ? (
            <ThemedText type="small" themeColor="onSurfaceVariant">
              {limits.note}
            </ThemedText>
          ) : null}
          {fixedUses ? null : (
            <TextField
              label="Max uses"
              value={maxUses}
              onChangeText={setMaxUses}
              keyboardType="number-pad"
              maxLength={3}
            />
          )}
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
