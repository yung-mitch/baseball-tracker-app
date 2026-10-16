import { Redirect, type Href } from 'expo-router';

// The app opens on the Games tab. This route is registered inside the signed-in
// guard in the root layout, so signed-out users still land on sign-in.
//
// The cast is deliberate: the generated typed-route union lists the Games tab
// as "/games/index" rather than "/games", which is the real URL.
export default function Index() {
  return <Redirect href={'/games' as Href} />;
}
