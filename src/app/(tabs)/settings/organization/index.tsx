import { useRouter, type Href } from 'expo-router';

import { OrganizationPicker } from '@/components/OrganizationPicker';
import { Card, Pill, PillRow, SectionTitle } from '@/components/league/settings-ui';
import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import { FormScreen, SecondaryButton } from '@/components/ui';
import { useLeague } from '@/lib/league-context';
import { roleLabel } from '@/lib/league-settings';
import { organizationRoleLabel } from '@/lib/league-switcher';
import { usePermissions } from '@/lib/permissions';

/**
 * The active organization: its leagues (with the user's role in each), and, by role, its
 * members, invites and billing. Any organization role sees the leagues and members (viewers
 * read-only); owners and admins add leagues and manage invites; only owners see billing. Someone
 * with no role in the organization, who reaches it only through a league, gets a notice:
 * league roles are managed in the league's own Settings.
 */
export default function OrganizationScreen() {
  const router = useRouter();
  const { activeOrganization, activeLeague, leaguesInActiveOrg } = useLeague();
  const perms = usePermissions();

  if (!activeOrganization || perms.organizationRole === null) {
    return (
      <NoAccess
        title="You're not a member of this organization"
        body="You work in its leagues, but the organization itself is managed by its owners and admins."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }

  const push = (path: string) => router.push(path as Href);

  return (
    <FormScreen>
      <Card>
        <ThemedText type="subtitle">{activeOrganization.name}</ThemedText>
        <ThemedText themeColor="onSurfaceVariant">
          {organizationRoleLabel(perms.organizationRole)}
        </ThemedText>
      </Card>
      <OrganizationPicker />

      <SectionTitle>Leagues</SectionTitle>
      {leaguesInActiveOrg.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">This organization has no leagues yet.</ThemedText>
      ) : (
        leaguesInActiveOrg.map((league) => (
          <Card key={league.id}>
            <ThemedText type="smallBold">{league.name}</ThemedText>
            <PillRow>
              {league.effectiveRole ? <Pill label={roleLabel(league.effectiveRole)} /> : null}
              {league.id === activeLeague?.id ? <Pill label="Active" tone="good" /> : null}
            </PillRow>
          </Card>
        ))
      )}
      {perms.canAddLeague ? (
        <SecondaryButton label="Add a league" onPress={() => push('/settings/organization/new-league')} />
      ) : null}

      <SectionTitle>People</SectionTitle>
      <SecondaryButton label="Members" onPress={() => push('/settings/organization/members')} />
      {perms.canManageOrgMembers ? (
        <SecondaryButton label="Invites" onPress={() => push('/settings/organization/invites')} />
      ) : null}
      {perms.canManageBilling ? (
        <SecondaryButton label="Billing" onPress={() => push('/settings/organization/billing')} />
      ) : null}

      <SecondaryButton
        label="Create an organization"
        onPress={() => push('/settings/organization/create')}
      />
    </FormScreen>
  );
}
