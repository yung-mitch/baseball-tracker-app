/** Which part of the app the root layout shows. Pure so it can be tested without a navigator. */
export type RouteGate = 'loading' | 'signed-out' | 'error' | 'onboarding' | 'app';

export function routeGate(state: {
  authLoading: boolean;
  signedIn: boolean;
  membershipsLoading: boolean;
  membershipsError: boolean;
  hasActiveLeague: boolean;
}): RouteGate {
  if (state.authLoading) return 'loading';
  if (!state.signedIn) return 'signed-out';
  if (state.membershipsLoading) return 'loading';
  // A failed background refresh with a league already in hand does not block the app.
  if (state.hasActiveLeague) return 'app';
  if (state.membershipsError) return 'error';
  // Signed in, loaded, no league (including a super admin when the database has none).
  return 'onboarding';
}
