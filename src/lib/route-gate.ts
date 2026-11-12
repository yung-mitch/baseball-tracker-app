/** Which part of the app the root layout shows. Pure so it can be tested without a navigator. */
export type RouteGate =
  | 'loading'
  | 'signed-out'
  | 'recovery'
  | 'confirmation'
  | 'error'
  | 'onboarding'
  | 'app';

export function routeGate(state: {
  authLoading: boolean;
  signedIn: boolean;
  /** A password-reset link is being handled (see PasswordRecovery in src/lib/auth.tsx). */
  passwordRecovery: boolean;
  /** A sign-up confirmation link is being handled (see EmailConfirmation in src/lib/auth.tsx). */
  emailConfirmation: boolean;
  membershipsLoading: boolean;
  membershipsError: boolean;
  hasActiveLeague: boolean;
}): RouteGate {
  // A reset link wins over everything else: it signs the user in with a recovery session, and
  // neither onboarding nor the tabs may take over before the new password is chosen.
  if (state.passwordRecovery) return 'recovery';
  // Next a confirmation link, until its outcome is shown. One that signs the user in ends at once
  // (the state is cleared), so the gate moves on to the app or onboarding.
  if (state.emailConfirmation) return 'confirmation';
  if (state.authLoading) return 'loading';
  if (!state.signedIn) return 'signed-out';
  if (state.membershipsLoading) return 'loading';
  // A failed background refresh with a league already in hand does not block the app.
  if (state.hasActiveLeague) return 'app';
  if (state.membershipsError) return 'error';
  // Signed in, loaded, in no league (including a super admin when the database has none).
  return 'onboarding';
}
