import { useState } from 'react';

import { useSession } from '@/lib/auth';

/**
 * Sign out with a busy flag and an error message, shared by every screen with a Sign out button.
 * On success the auth listener swaps the navigator, so `signingOut` is only reset on failure.
 */
export function useSignOut() {
  const { signOut } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (signingOut) return;
    setSigningOut(true);
    setError(null);
    try {
      await signOut();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign out.');
      setSigningOut(false);
    }
  }

  return { signOut: () => void run(), signingOut, error };
}
