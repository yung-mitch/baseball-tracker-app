import { Redirect, type Href } from 'expo-router';

import { useLeague } from '@/lib/league-context';

// The app opens on the Home tab, or on the empty-organization screen when the active
// organization has no league the user can reach. This route is registered inside the signed-in
// guards in the root layout, so signed-out users still land on sign-in.
//
// The casts are deliberate: the generated typed-route union lists the Home tab
// as "/home/index" rather than "/home", which is the real URL.
export default function Index() {
  const { activeLeague } = useLeague();
  return <Redirect href={(activeLeague ? '/home' : '/empty-organization') as Href} />;
}
