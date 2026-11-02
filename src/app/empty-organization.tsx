import { EmptyOrganization } from '@/components/EmptyOrganization';

// Registered inside the empty-organization guard in the root layout (see src/lib/route-gate.ts).
export default function EmptyOrganizationScreen() {
  return <EmptyOrganization />;
}
