/** Pure labels for the league switcher. */
import type { LeagueMembership } from '@/lib/memberships';

/**
 * The line under a league's name in the switcher: "Original owner", "Owner", "Scorer" or
 * "Viewer"; "Super admin" for a super admin with no membership row there.
 */
export function leagueRoleLabel(league: Pick<LeagueMembership, 'role' | 'isOriginalOwner'>): string {
  if (league.isOriginalOwner) return 'Original owner';
  switch (league.role) {
    case 'owner':
      return 'Owner';
    case 'scorer':
      return 'Scorer';
    case 'viewer':
      return 'Viewer';
    default:
      return 'Super admin';
  }
}
