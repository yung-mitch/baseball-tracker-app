import { EmptyState } from '@/components/ui';

/**
 * League account: a stub since billing moved to the organization (Phase 8, G7, D-77). The
 * league's account table is gone, so this screen makes no query; the organization's billing
 * screen replaces it (Phase 8 Task 7).
 */
export default function AccountScreen() {
  return (
    <EmptyState
      title="Billing moved to Organization"
      body="Plan and billing details now belong to your organization. They will be managed from the Organization settings."
    />
  );
}
