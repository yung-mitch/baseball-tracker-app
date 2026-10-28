import { usePathname, useRouter } from 'expo-router';

import { HeaderButton } from '@/components/ui';
import { goBackOr, parentOf } from '@/lib/nav';

/**
 * A header-left Back control (D-67): returns to the previous screen, or, with no history (a deep
 * link, a web reload), to the screen's logical parent. HeaderButton gives the 44 pt touch target.
 * `hasHistory` says whether the screen's own stack has a screen below it; the router alone cannot
 * tell, as it also counts other tabs.
 */
export function BackButton({ hasHistory }: { hasHistory?: boolean } = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const stackRouter = { ...router, canGoBack: () => hasHistory ?? router.canGoBack() };
  return <HeaderButton label="Back" onPress={() => goBackOr(stackRouter, parentOf(pathname))} />;
}

/**
 * `headerLeft` for a stack's non-first screens. A headerLeft that returns nothing hides the
 * platform's own back control (checked on web), so this one is always drawn: with a screen below it
 * in the stack it goes back, without one it goes to the logical parent.
 */
export const backHeaderLeft = ({ canGoBack }: { canGoBack?: boolean }) => (
  <BackButton hasHistory={!!canGoBack} />
);
