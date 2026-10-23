import { routeGate } from '@/lib/route-gate';

const base = {
  authLoading: false,
  signedIn: true,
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
  it('shows the error state when loading failed and there is no league', () => {
    expect(routeGate({ ...base, hasActiveLeague: false, membershipsError: true })).toBe('error');
  });
  it('keeps the app up when a refresh fails but a league is already loaded', () => {
    expect(routeGate({ ...base, membershipsError: true })).toBe('app');
  });
});
