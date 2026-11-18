import AsyncStorage from '@react-native-async-storage/async-storage';

import { normalizeInviteCode } from '@/lib/league-onboarding';

/**
 * A join link opened while signed out (D-143). The code is kept on this device while the person
 * signs up or signs in, which can leave the app (a confirmation email, Google or GitHub). Once
 * signed in, the app goes back to the join screen with it. Cleared when the invite is used or
 * dismissed. Storage failures are ignored: the person can still type the code.
 */
export const PENDING_INVITE_KEY = 'mllb.pending-invite';

/** Codes are 8 letters and digits; anything else is not kept. */
const CODE = /^[A-Z0-9]{4,16}$/;

export async function savePendingInvite(code: string): Promise<void> {
  const normalized = normalizeInviteCode(code);
  if (!CODE.test(normalized)) return;
  try {
    await AsyncStorage.setItem(PENDING_INVITE_KEY, normalized);
  } catch {
    // Not kept: the join screen still shows the code to enter.
  }
}

export async function readPendingInvite(): Promise<string | null> {
  try {
    const code = await AsyncStorage.getItem(PENDING_INVITE_KEY);
    return code && CODE.test(code) ? code : null;
  } catch {
    return null;
  }
}

export async function clearPendingInvite(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // Nothing to do.
  }
}
