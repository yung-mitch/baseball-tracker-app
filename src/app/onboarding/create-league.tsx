import { CreateLeagueForm } from '@/components/league/CreateLeagueForm';

// Once the new league is active the root layout's guard swaps onboarding for the app, which
// opens on Home, so there is nothing to navigate to here.
export default function OnboardingCreateLeague() {
  return <CreateLeagueForm onDone={() => {}} />;
}
