import { useRouter, type Href } from 'expo-router';
import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Card, Pill, PillRow, SectionTitle } from '@/components/league/settings-ui';
import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import { SelectField, ErrorText, ListError, LoadingState, SecondaryButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useSession } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { useChangeMember, useLeagueMembers, type MemberChange } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { adminErrorMessage, roleLabel, settingsSections } from '@/lib/league-settings';
import {
  groupMembers,
  leagueRowActions,
  memberName,
  sortRoles,
  type Caller,
  type RowActions,
} from '@/lib/members';
import type { LeagueMember, LeagueRole } from '@/lib/memberships';
import { usePermissions } from '@/lib/permissions';

export default function MembersScreen() {
  const theme = useTheme();
  const { activeLeague, isSuperAdmin } = useLeague();
  const userId = useSession().session?.user.id ?? null;
  const perms = usePermissions();
  const members = useLeagueMembers();
  const change = useChangeMember();
  const router = useRouter();
  const scrollRef = useRef<ScrollView>(null);
  // The error sits at the top of the list: bring it into view when a change fails.
  useEffect(() => {
    if (change.isError) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [change.isError, change.error]);

  if (!activeLeague || !userId || !settingsSections(perms).members) {
    return (
      <NoAccess
        title="You can't see members"
        body="Members are shown to members of the league."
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

  const caller: Caller = { userId, isSuperAdmin, league: activeLeague };
  const groups = groupMembers(members.data);
  const busy = change.isPending;

  function apply(next: MemberChange, confirm?: { title: string; message: string; confirmLabel: string }) {
    const run = () => change.mutate(next);
    if (confirm) confirmDestructive(confirm, run);
    else run();
  }

  const selfWarning = {
    title: 'Change your own role?',
    message: 'You may lose access to parts of this league.',
    confirmLabel: 'Change',
  };

  const leagueRow = (member: LeagueMember) => {
    const name = memberName(member);
    const current = member.role;
    const self = member.user_id === userId;
    return (
      <MemberRow
        key={`league-${member.user_id}`}
        member={member}
        current={current}
        actions={leagueRowActions(caller, member)}
        busy={busy}
        removeLabel={self ? 'Leave league' : 'Remove from league'}
        onSetRole={(role) =>
          apply(
            { kind: 'league-role', userId: member.user_id, role },
            // Owner is the highest-impact grant: always confirm it.
            role === 'owner'
              ? {
                  title: self ? 'Make yourself an owner?' : `Make ${name} an owner?`,
                  message: `${self ? 'You' : name} will be able to change anyone's role in ${activeLeague.name}, delete it and manage everything in it.`,
                  confirmLabel: 'Make owner',
                }
              : self
                ? selfWarning
                : undefined
          )
        }
        onRemove={() =>
          apply(
            { kind: 'remove-league', userId: member.user_id },
            {
              title: self ? 'Leave this league?' : `Remove ${name}?`,
              message: `${self ? 'You' : name} will lose access to ${activeLeague.name}.`,
              confirmLabel: self ? 'Leave' : 'Remove',
            }
          )
        }
      />
    );
  };

  const empty =
    groups.owners.length === 0 && groups.scorers.length === 0 && groups.viewers.length === 0;

  return (
    <ScrollView
      ref={scrollRef}
      style={{ backgroundColor: theme.surface }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}>
      {settingsSections(perms).invites ? (
        <SecondaryButton label="Invite people" onPress={() => router.push('/settings/invites' as Href)} />
      ) : null}
      {change.isError ? (
        <ErrorText>{adminErrorMessage(change.error, 'Could not update the member.')}</ErrorText>
      ) : null}
      {empty ? <ThemedText themeColor="onSurfaceVariant">No members to show.</ThemedText> : null}

      {groups.owners.length > 0 ? (
        <>
          <SectionTitle>Owners</SectionTitle>
          {groups.owners.map(leagueRow)}
        </>
      ) : null}

      {groups.scorers.length > 0 ? (
        <>
          <SectionTitle>Scorers</SectionTitle>
          {groups.scorers.map(leagueRow)}
        </>
      ) : null}

      {groups.viewers.length > 0 ? (
        <>
          <SectionTitle>Viewers</SectionTitle>
          {groups.viewers.map(leagueRow)}
        </>
      ) : null}
    </ScrollView>
  );
}

function MemberRow({
  member,
  current,
  actions,
  busy,
  removeLabel,
  onSetRole,
  onRemove,
}: {
  member: LeagueMember;
  current: LeagueRole;
  actions: RowActions;
  busy: boolean;
  removeLabel: string;
  onSetRole: (role: LeagueRole) => void;
  onRemove: () => void;
}) {
  const name = memberName(member);
  const options = sortRoles([current, ...actions.roles]);
  const labels = options.map((r) => roleLabel(r));

  return (
    <Card>
      <ThemedText style={styles.name}>{name}</ThemedText>
      {member.email ? (
        <ThemedText type="small" themeColor="onSurfaceVariant">
          {member.email}
        </ThemedText>
      ) : null}
      <PillRow>
        <Pill label={member.is_original_owner ? 'Original owner' : roleLabel(current)} />
      </PillRow>
      {actions.roles.length > 0 ? (
        <View style={busy ? styles.busy : undefined}>
          <SelectField
            label={`Role for ${name}`}
            options={labels}
            value={roleLabel(current)}
            allowClear={false}
            onChange={(label) => {
              const next = options[labels.indexOf(label ?? '')];
              if (next && next !== current) onSetRole(next);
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
    padding: Spacing.md,
    gap: Spacing.md,
  },
  name: { fontWeight: '600' },
  // While a change is saving, the role chips ignore taps.
  busy: { pointerEvents: 'none', opacity: 0.5 },
});
