import { routeGate } from '@/lib/route-gate';

const base = {
  authLoading: false,
  signedIn: true,
  passwordRecovery: false,
  membershipsLoading: false,
  membershipsError: false,
  hasActiveLeague: true,
};

describe('routeGate', () => {
  it('waits while the session is resolving', () => {
    expect(routeGate({ ...base, authLoading: true, signedIn: false })).toBe('loading');
  });
  it('sends signed-out users to sign-in', () => {
    expect(routeGate({ ...base, signedIn: false, hasActiveLeague: false })).toBe('signed-out');
  });
  it('waits while memberships load', () => {
    expect(routeGate({ ...base, membershipsLoading: true, hasActiveLeague: false })).toBe('loading');
  });
  it('shows the app with an active league', () => {
    expect(routeGate(base)).toBe('app');
  });
  it('sends a signed-in user with no league to onboarding', () => {
    expect(routeGate({ ...base, hasActiveLeague: false })).toBe('onboarding');
  });
  it('sends a user whose organization has no reachable league to the empty-organization state', () => {
    expect(routeGate({ ...base, hasActiveLeague: false, hasActiveOrganization: true })).toBe(
      'empty-organization'
    );
  });
  it('still shows the error state before the empty-organization state', () => {
    expect(
      routeGate({ ...base, hasActiveLeague: false, hasActiveOrganization: true, membershipsError: true })
    ).toBe('error');
  });
  it('shows the error state when loading failed and there is no league', () => {
    expect(routeGate({ ...base, hasActiveLeague: false, membershipsError: true })).toBe('error');
  });
  it('keeps the app up when a refresh fails but a league is already loaded', () => {
    expect(routeGate({ ...base, membershipsError: true })).toBe('app');
  });
  it('shows the reset screen while a reset link is handled, signed in or not', () => {
    expect(routeGate({ ...base, passwordRecovery: true })).toBe('recovery');
    expect(routeGate({ ...base, passwordRecovery: true, signedIn: false })).toBe('recovery');
    expect(routeGate({ ...base, passwordRecovery: true, authLoading: true })).toBe('recovery');
    expect(routeGate({ ...base, passwordRecovery: true, hasActiveLeague: false })).toBe('recovery');
    expect(routeGate({ ...base, passwordRecovery: true, membershipsLoading: true })).toBe('recovery');
  });
});
