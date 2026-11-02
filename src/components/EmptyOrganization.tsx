import { useRouter, type Href } from 'expo-router';
import type { PropsWithChildren } from 'react';

import { OrganizationPicker } from '@/components/OrganizationPicker';
import { EmptyState, FormScreen, SecondaryButton } from '@/components/ui';
import { useLeague } from '@/lib/league-context';
import { usePermissions } from '@/lib/permissions';

export const ADD_FIRST_LEAGUE_ROUTE = '/settings/organization/new-league';

/**
 * Shown when the active organization has no league the user can reach. Owners and admins are
 * sent to add the first one; everyone else is told they have no access yet. Either way the user
 * can switch organization here and reach Settings.
 */
export function EmptyOrganization() {
  const router = useRouter();
  const { activeOrganization } = useLeague();
  const { canAddLeague } = usePermissions();

  return (
    <FormScreen>
      {canAddLeague ? (
        <EmptyState
          title="No leagues yet"
          body={`${activeOrganization?.name ?? 'This organization'} has no leagues yet.`}
          actionLabel="Add your first league"
          onAction={() => router.push(ADD_FIRST_LEAGUE_ROUTE as Href)}
        />
      ) : (
        <EmptyState
          title="You don't have access to a league in this organization yet"
          body="Ask an organization owner or admin to add you to a league."
        />
      )}
      <OrganizationPicker />
      <SecondaryButton label="Settings" onPress={() => router.push('/settings' as Href)} />
    </FormScreen>
  );
}

/**
 * Renders its children only while a league is active; in an organization with no reachable league
 * it renders the empty-organization state instead. The league tabs (Home, Games, Rosters, Stats)
 * wrap their screens in it, so their league-scoped queries never run without a league and a
 * screen never sits on a spinner that cannot finish.
 */
export function WithActiveLeague({ children }: PropsWithChildren) {
  const { activeLeague } = useLeague();
  return activeLeague ? <>{children}</> : <EmptyOrganization />;
}
