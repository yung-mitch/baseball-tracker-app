import { useState } from 'react';

import { redeemInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import {
  LEAGUE_RELOAD_FAILED_MESSAGE,
  normalizeInviteCode,
  redeemErrorMessage,
  type RedeemResult,
} from '@/lib/league-onboarding';

/**
 * Redeems an invite code and makes the league it names the active one. Shared by the join form
 * and the join-link screen (D-143). `join` resolves true once the league is open.
 *
 * A failed reload of the memberships after a successful redeem stops there (never switching to
 * another league); calling `join` again then only reloads, since the code may be single use.
 */
export function useJoinLeague() {
  const { refresh, setActiveLeague } = useLeague();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // What was already joined when reloading the memberships afterwards failed.
  const [joined, setJoined] = useState<RedeemResult | null>(null);

  async function activate(result: RedeemResult): Promise<boolean> {
    setError(null);
    setSubmitting(true);
    try {
      await refresh();
    } catch {
      setError(LEAGUE_RELOAD_FAILED_MESSAGE);
      setSubmitting(false);
      return false;
    }
    await setActiveLeague(result.leagueId);
    setJoined(null);
    setSubmitting(false);
    return true;
  }

  async function join(code: string): Promise<boolean> {
    if (submitting) return false;
    if (joined) return activate(joined);
    const normalized = normalizeInviteCode(code);
    if (!normalized) {
      setError('Enter the invite code.');
      return false;
    }
    setError(null);
    setSubmitting(true);
    let result: RedeemResult;
    try {
      result = await redeemInvite(normalized);
    } catch (e) {
      setError(redeemErrorMessage(e as { code?: unknown; message?: unknown }));
      setSubmitting(false);
      return false;
    }
    setJoined(result);
    return activate(result);
  }

  return { join, error, setError, submitting, retrying: joined !== null };
}
