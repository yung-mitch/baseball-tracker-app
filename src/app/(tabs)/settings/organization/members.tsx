import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Card, Pill, SectionTitle } from '@/components/league/settings-ui';
import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import { ChipGroup, ErrorText, ListError, LoadingState, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useSession } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { useLeague } from '@/lib/league-context';
import { adminErrorMessage } from '@/lib/league-settings';
import { organizationRoleLabel } from '@/lib/league-switcher';
import { memberName, orgRowActions, type RowActions } from '@/lib/members';
import type { OrgRole, OrganizationMember } from '@/lib/memberships';
import {
  useChangeOrgMember,
  useOrganizationMembers,
  type OrgMemberChange,
} from '@/lib/organization-api';
import { usePermissions } from '@/lib/permissions';

const ROLE_ORDER: OrgRole[] = ['owner', 'admin', 'viewer'];
const GROUP_TITLES: Record<OrgRole, string> = { owner: 'Owners', admin: 'Admins', viewer: 'Viewers' };

/**
 * The organization's members and roles, by the G9 ladder: owners change any role, admins only
 * admin and viewer and never an owner, viewers see the list and may leave. The database refuses
 * what the controls hide; its "last owner" refusal is shown in plain words.
 */
export default function OrganizationMembersScreen() {
  const theme = useTheme();
  const { activeOrganization } = useLeague();
  const userId = useSession().session?.user.id ?? null;
  const perms = usePermissions();
  const members = useOrganizationMembers();
  const change = useChangeOrgMember();
  const scrollRef = useRef<ScrollView>(null);
  // The error sits at the top of the list: bring it into view when a change fails.
  useEffect(() => {
    if (change.isError) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [change.isError, change.error]);

  if (!activeOrganization || !userId || perms.organizationRole === null) {
    return (
      <NoAccess
        title="You can't see this organization's members"
        body="Only people with a role in the organization can see its members."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }
  if (members.isPending) return <LoadingState />;
  if (members.isError) {
    return (
      <ListError
        message={adminErrorMessage(members.error, 'Could not load the members.')}
        onRetry={() => void members.refetch()}
      />
    );
  }

  const orgName = activeOrganization.name;
  const busy = change.isPending;
  const uid = userId;

  function apply(next: OrgMemberChange, confirm?: { title: string; message: string; confirmLabel: string }) {
    const run = () => change.mutate(next);
    if (confirm) confirmDestructive(confirm, run);
    else run();
  }

  const row = (member: OrganizationMember) => {
    const name = memberName(member);
    const self = member.user_id === uid;
    return (
      <OrgMemberRow
        key={member.user_id}
        member={member}
        actions={orgRowActions(perms, uid, member)}
        busy={busy}
        removeLabel={self ? 'Leave organization' : 'Remove from organization'}
        onSetRole={(role) =>
          apply(
            { kind: 'role', userId: member.user_id, role },
            // Owner is the highest-impact grant, and changing your own role can lock you out.
            role === 'owner'
              ? {
                  title: `Make ${self ? 'yourself' : name} an owner?`,
                  message: `${self ? 'You' : name} will control billing, every league in ${orgName} and everyone's role, including yours.`,
                  confirmLabel: 'Make owner',
                }
              : self
                ? {
                    title: 'Change your own role?',
                    message: `You may lose access to parts of ${orgName}.`,
                    confirmLabel: 'Change',
                  }
                : undefined
          )
        }
        onRemove={() =>
          apply(
            { kind: 'remove', userId: member.user_id },
            {
              title: self ? 'Leave this organization?' : `Remove ${name}?`,
              message: `${self ? 'You' : name} will lose every organization role in ${orgName}. League and team roles are not affected.`,
              confirmLabel: self ? 'Leave' : 'Remove',
            }
          )
        }
      />
    );
  };

  const groups = ROLE_ORDER.map((role) => ({
    role,
    members: members.data.filter((m) => m.role === role),
  })).filter((g) => g.members.length > 0);

  return (
    <ScrollView
      ref={scrollRef}
      style={{ backgroundColor: theme.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}>
      {change.isError ? (
        <ErrorText>{adminErrorMessage(change.error, 'Could not update the member.')}</ErrorText>
      ) : null}
      {!perms.canManageOrgMembers ? (
        <ThemedText type="small" themeColor="textSecondary">
          Only owners and admins can change roles.
        </ThemedText>
      ) : null}
      {groups.length === 0 ? <ThemedText themeColor="textSecondary">No members to show.</ThemedText> : null}
      {groups.map((group) => (
        <View key={group.role} style={styles.group}>
          <SectionTitle>{GROUP_TITLES[group.role]}</SectionTitle>
          {group.members.map(row)}
        </View>
      ))}
    </ScrollView>
  );
}

function OrgMemberRow({
  member,
  actions,
  busy,
  removeLabel,
  onSetRole,
  onRemove,
}: {
  member: OrganizationMember;
  actions: RowActions<OrgRole>;
  busy: boolean;
  removeLabel: string;
  onSetRole: (role: OrgRole) => void;
  onRemove: () => void;
}) {
  const name = memberName(member);
  const options = ROLE_ORDER.filter((r) => r === member.role || actions.roles.includes(r));
  const labels = options.map(organizationRoleLabel);

  return (
    <Card>
      <ThemedText style={styles.name}>{name}</ThemedText>
      {member.email ? (
        <ThemedText type="small" themeColor="textSecondary">
          {member.email}
        </ThemedText>
      ) : null}
      <Pill label={organizationRoleLabel(member.role)} />
      {actions.roles.length > 0 ? (
        <View style={busy ? styles.busy : undefined}>
          <ChipGroup
            label={`Role for ${name}`}
            options={labels}
            value={organizationRoleLabel(member.role)}
            allowClear={false}
            onChange={(label) => {
              const next = options[labels.indexOf(label ?? '')];
              if (next && next !== member.role) onSetRole(next);
            }}
          />
        </View>
      ) : null}
      {actions.canRemove ? (
        <SecondaryButton
          label={removeLabel}
          accessibilityLabel={`${removeLabel}: ${name}`}
          destructive
          disabled={busy}
          onPress={onRemove}
        />
      ) : null}
    </Card>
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
  group: { gap: Spacing.two },
  name: { fontWeight: '600' },
  // While a change is saving, the role chips ignore taps.
  busy: { pointerEvents: 'none', opacity: 0.5 },
});
