/** Pure labels for the league switcher and the organization picker. */
import type { OrgRole } from '@/lib/memberships';

const ORG_ROLE_LABELS: Record<OrgRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  viewer: 'Viewer',
};

/** An organization role's display name; "Through a league" when the user has none (they reach it only via a league). */
export function organizationRoleLabel(role: OrgRole | null): string {
  return role ? ORG_ROLE_LABELS[role] : 'Through a league';
}
