import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Card, Pill, PillRow, SectionTitle } from '@/components/league/settings-ui';
import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import { ChipGroup, ErrorText, ListError, LoadingState, SecondaryButton } from '@/components/ui';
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
  teamRowActions,
  visibleMemberGroups,
  type Caller,
  type RowActions,
} from '@/lib/members';
import type { LeagueMember, LeagueRole, TeamRole } from '@/lib/memberships';
import { usePermissions } from '@/lib/permissions';

export default function MembersScreen() {
  const theme = useTheme();
  const { activeLeague, isSuperAdmin } = useLeague();
  const userId = useSession().session?.user.id ?? null;
  const perms = usePermissions();
  const members = useLeagueMembers();
  const change = useChangeMember();
  const scrollRef = useRef<ScrollView>(null);
  // The error sits at the top of the list: bring it into view when a change fails.
  useEffect(() => {
    if (change.isError) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [change.isError, change.error]);

  if (!activeLeague || !userId || !settingsSections(perms, activeLeague).members) {
    return (
      <NoAccess
        title="You can't manage members"
        body="Only league staff and team managers can manage members."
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
  const groups = visibleMemberGroups(groupMembers(members.data), caller);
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
    const current = member.league_role as LeagueRole;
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
            // Commissioner is the highest-impact grant: always confirm it.
            role === 'commissioner'
              ? {
                  title: self ? 'Make yourself a commissioner?' : `Make ${name} a commissioner?`,
                  message: `${self ? 'You' : name} will control billing, can delete ${activeLeague.name} and can change anyone's role, including yours.`,
                  confirmLabel: 'Make commissioner',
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
              message: `${self ? 'You' : name} will lose every role in ${activeLeague.name}, including team roles.`,
              confirmLabel: self ? 'Leave' : 'Remove',
            }
          )
        }
      />
    );
  };

  const empty =
    groups.inherited.length === 0 &&
    groups.staff.length === 0 &&
    groups.teams.length === 0 &&
    groups.viewers.length === 0;

  return (
    <ScrollView
      ref={scrollRef}
      style={{ backgroundColor: theme.surface }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}>
      {change.isError ? (
        <ErrorText>{adminErrorMessage(change.error, 'Could not update the member.')}</ErrorText>
      ) : null}
      {empty ? <ThemedText themeColor="onSurfaceVariant">No members to show.</ThemedText> : null}

      {groups.inherited.length > 0 ? (
        <>
          <SectionTitle>From the organization</SectionTitle>
          <ThemedText type="small" themeColor="onSurfaceVariant">
            These people act in this league through their organization role. Change them on the
            Organization screen.
          </ThemedText>
          {groups.inherited.map((member) => (
            <Card key={`inherited-${member.user_id}`}>
              <ThemedText style={styles.name}>{memberName(member)}</ThemedText>
              {member.email ? (
                <ThemedText type="small" themeColor="onSurfaceVariant">
                  {member.email}
                </ThemedText>
              ) : null}
              <PillRow>
                <Pill label={`${roleLabel(member.inherited_role ?? 'viewer')}, via organization`} />
              </PillRow>
            </Card>
          ))}
        </>
      ) : null}

      {groups.staff.length > 0 ? (
        <>
          <SectionTitle>League staff</SectionTitle>
          {groups.staff.map(leagueRow)}
        </>
      ) : null}

      {groups.teams.length > 0 ? (
        <>
          <SectionTitle>Teams</SectionTitle>
          {groups.teams.map((team) => (
            <View key={team.teamId} style={styles.team}>
              <ThemedText type="smallBold">{team.teamName}</ThemedText>
              {team.members.map(({ member, role }) => {
                const name = memberName(member);
                const self = member.user_id === userId;
                return (
                  <MemberRow
                    key={`${team.teamId}-${member.user_id}`}
                    member={member}
                    current={role}
                    actions={teamRowActions(caller, member, team.teamId, role)}
                    busy={busy}
                    removeLabel={self ? `Leave ${team.teamName}` : `Remove from ${team.teamName}`}
                    roleGroupLabel={`${name} on ${team.teamName}`}
                    onSetRole={(next) =>
                      apply(
                        { kind: 'team-role', teamId: team.teamId, userId: member.user_id, role: next },
                        self ? selfWarning : undefined
                      )
                    }
                    onRemove={() =>
                      apply(
                        { kind: 'remove-team', teamId: team.teamId, userId: member.user_id },
                        {
                          title: self ? `Leave ${team.teamName}?` : `Remove ${name}?`,
                          message: `${self ? 'You' : name} will no longer be on ${team.teamName}.`,
                          confirmLabel: self ? 'Leave' : 'Remove',
                        }
                      )
                    }
                  />
                );
              })}
            </View>
          ))}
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

function MemberRow<R extends LeagueRole | TeamRole>({
  member,
  current,
  actions,
  busy,
  removeLabel,
  roleGroupLabel,
  onSetRole,
  onRemove,
}: {
  member: LeagueMember;
  current: R;
  actions: RowActions<R>;
  busy: boolean;
  removeLabel: string;
  /** Accessible name of the role chips; defaults to the member's name. */
  roleGroupLabel?: string;
  onSetRole: (role: R) => void;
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
        {member.league_role ? <Pill label={roleLabel(member.league_role)} /> : null}
        {member.team_roles.map((t) => (
          <Pill key={t.team_id} label={`${roleLabel(t.role)}, ${t.team_name}`} tone="muted" />
        ))}
      </PillRow>
      {actions.roles.length > 0 ? (
        <View style={busy ? styles.busy : undefined}>
          <ChipGroup
            label={`Role for ${roleGroupLabel ?? name}`}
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
  team: { gap: Spacing.sm },
  name: { fontWeight: '600' },
  // While a change is saving, the role chips ignore taps.
  busy: { pointerEvents: 'none', opacity: 0.5 },
});
