import { CreateOrganizationForm } from '@/components/league/CreateOrganizationForm';

// Once the new organization and league are active the root layout's guard swaps onboarding for
// the app, so there is nothing to navigate to here.
export default function OnboardingCreateOrganization() {
  return <CreateOrganizationForm onDone={() => {}} />;
}
