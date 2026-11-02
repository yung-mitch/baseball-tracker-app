/** Which part of the app the root layout shows. Pure so it can be tested without a navigator. */
export type RouteGate =
  | 'loading'
  | 'signed-out'
  | 'recovery'
  | 'error'
  | 'onboarding'
  | 'empty-organization'
  | 'app';

export function routeGate(state: {
  authLoading: boolean;
  signedIn: boolean;
  /** A password-reset link is being handled (see PasswordRecovery in src/lib/auth.tsx). */
  passwordRecovery: boolean;
  membershipsLoading: boolean;
  membershipsError: boolean;
  hasActiveLeague: boolean;
  /** The user belongs to at least one organization (the active one may have no reachable league). */
  hasActiveOrganization?: boolean;
}): RouteGate {
  // A reset link wins over everything else: it signs the user in with a recovery session, and
  // neither onboarding nor the tabs may take over before the new password is chosen.
  if (state.passwordRecovery) return 'recovery';
  if (state.authLoading) return 'loading';
  if (!state.signedIn) return 'signed-out';
  if (state.membershipsLoading) return 'loading';
  // A failed background refresh with a league already in hand does not block the app.
  if (state.hasActiveLeague) return 'app';
  if (state.membershipsError) return 'error';
  // An organization without a league the user can reach: add one, or switch organization.
  if (state.hasActiveOrganization) return 'empty-organization';
  // Signed in, loaded, in no organization (including a super admin when the database has none).
  return 'onboarding';
}
