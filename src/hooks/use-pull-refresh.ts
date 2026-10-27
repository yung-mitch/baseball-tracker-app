import { useCallback, useEffect, useRef, useState } from 'react';

type Refetch = () => unknown;

/**
 * Pull-to-refresh for a screen: `onRefresh` calls every refetch in `refetches` (read at pull time,
 * so a new query result is used) and `refreshing` is true until all of them settle. A failed
 * refetch only ends the spinner; the query's own error state shows on the screen.
 */
export function usePullRefresh(refetches: () => Refetch[]): { refreshing: boolean; onRefresh: () => void } {
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(refetches);
  useEffect(() => {
    latest.current = refetches;
  });
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    Promise.allSettled(latest.current().map((refetch) => refetch())).finally(() => setRefreshing(false));
  }, []);
  return { refreshing, onRefresh };
}
