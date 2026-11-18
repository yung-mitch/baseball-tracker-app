import { usePathname, useRouter, type Href } from 'expo-router';
import { useEffect } from 'react';

import { readPendingInvite } from '@/lib/pending-invite';

/**
 * After sign-up or sign-in (D-143): when a join link was opened while signed out, go back to the
 * join screen with its code. Mounted by the root layout only once the person is signed in (the
 * app or onboarding), so it runs once per sign-in. The join screen clears the kept code.
 */
export function PendingInviteRedirect() {
  const router = useRouter();
  const pathname = usePathname();
  const onJoin = pathname === '/join';

  useEffect(() => {
    if (onJoin) return;
    let cancelled = false;
    void readPendingInvite().then((code) => {
      if (code && !cancelled) router.replace({ pathname: '/join', params: { code } } as unknown as Href);
    });
    return () => {
      cancelled = true;
    };
    // Only on mount: a later visit elsewhere must not bounce back to the join screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
