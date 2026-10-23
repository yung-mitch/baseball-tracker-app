import { parseRedeemResult, type RedeemResult } from '@/lib/league-onboarding';
import { supabase } from '@/lib/supabase';

/** Creates a league (the caller becomes its commissioner) and returns its id. */
export async function createLeague(name: string, timezone: string): Promise<string> {
  const { data, error } = await supabase.rpc('create_league', {
    p_name: name.trim(),
    p_timezone: timezone,
  });
  if (error) throw error;
  if (typeof data !== 'string') throw new Error('Unexpected response from the server.');
  return data;
}

/** Redeems an invite code. The server matches codes case-insensitively and trims them. */
export async function redeemInvite(code: string): Promise<RedeemResult> {
  const { data, error } = await supabase.rpc('redeem_invite', { p_code: code });
  if (error) throw error;
  return parseRedeemResult(data);
}
