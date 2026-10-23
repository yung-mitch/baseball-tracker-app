import { JoinLeagueForm } from '@/components/league/JoinLeagueForm';

// Once the joined league is active the root layout's guard swaps onboarding for the app, so
// there is nothing to navigate to here.
export default function OnboardingJoin() {
  return <JoinLeagueForm onDone={() => {}} />;
}
