import { Redirect, type Href } from 'expo-router';

// The app opens on the Home tab. The root layout only registers this route for users with an
// active league (everyone else sees onboarding).
//
// The casts are deliberate: the generated typed-route union lists the Home tab
// as "/home/index" rather than "/home", which is the real URL.
export default function Index() {
  return <Redirect href={'/home' as Href} />;
}
