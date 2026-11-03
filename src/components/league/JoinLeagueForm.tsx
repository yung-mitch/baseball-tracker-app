import { useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, FormScreen, PrimaryButton, TextField } from '@/components/ui';
import { redeemInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import {
  LEAGUE_RELOAD_FAILED_MESSAGE,
  normalizeInviteCode,
  redeemErrorMessage,
  type RedeemResult,
} from '@/lib/league-onboarding';

/**
 * Redeems an invite code, makes what it granted active, then calls `onDone`. Shared by the
 * onboarding route and the signed-in route reachable from Settings. A league or team invite opens
 * that league (switching organization first when it is another one); an organization invite opens
 * the organization (its remembered or first league).
 */
export function JoinLeagueForm({ onDone }: { onDone: () => void }) {
  const { refresh, setActiveLeague, setActiveOrganization, activeOrganization } = useLeague();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // What was already joined when reloading the memberships afterwards failed.
  const [joined, setJoined] = useState<RedeemResult | null>(null);

  async function onSubmit() {
    if (submitting) return;
    if (joined) {
      await activate(joined);
      return;
    }
    const normalized = normalizeInviteCode(code);
    if (!normalized) {
      setError('Enter the invite code.');
      return;
    }
    setError(null);
    setSubmitting(true);
    let result: RedeemResult;
    try {
      result = await redeemInvite(normalized);
    } catch (e) {
      setError(redeemErrorMessage(e as { code?: unknown; message?: unknown }));
      setSubmitting(false);
      return;
    }
    setJoined(result);
    await activate(result);
  }

  // Opens what was joined once the memberships list it. A failed reload stops here (never
  // switching to another league) and a retry only reloads: the code may be single-use.
  async function activate(result: RedeemResult) {
    setError(null);
    setSubmitting(true);
    try {
      await refresh();
    } catch {
      setError(LEAGUE_RELOAD_FAILED_MESSAGE);
      setSubmitting(false);
      return;
    }
    const { organizationId, leagueId } = result;
    if (organizationId && organizationId !== activeOrganization?.id) {
      // Another organization: it opens on the joined league, or (an organization invite) on its
      // remembered or first league.
      await setActiveOrganization(organizationId, leagueId ?? undefined);
    } else if (leagueId) {
      await setActiveLeague(leagueId);
    }
    setJoined(null);
    setSubmitting(false);
    onDone();
  }

  return (
    <FormScreen>
      <ThemedText themeColor="onSurfaceVariant">
        Ask an organization, league or team admin for an invite code, then enter it below.
      </ThemedText>
      <TextField
        label="Invite code"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        value={code}
        onChangeText={(text) => setCode(text.toUpperCase())}
        onSubmitEditing={onSubmit}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton
        label={joined ? 'Try again' : 'Join league'}
        onPress={onSubmit}
        loading={submitting}
      />
    </FormScreen>
  );
}
