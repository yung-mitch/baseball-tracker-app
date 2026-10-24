import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Remembers which password-reset links were already handled, across app launches. Android
 * re-delivers the launch intent when a killed app is reopened from Recents, so the same link
 * would otherwise be used again (and its session put back).
 *
 * Only a fingerprint of the link is stored: a 53-bit non-cryptographic hash of the whole URL.
 * It identifies a link that comes back verbatim, and cannot be turned back into the tokens in
 * it (they carry far more entropy than the hash). The list is bounded and entries expire.
 */

export const HANDLED_RECOVERY_LINKS_KEY = 'mllb.handledRecoveryLinks';
/** Older entries are dropped: by then the link's tokens have long expired anyway. */
export const HANDLED_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_HANDLED_LINKS = 20;

export type HandledLink = { f: string; t: number };

/** cyrb53: a fast 53-bit string hash (public domain), as hex. Not for secrets or security. */
export function recoveryLinkFingerprint(url: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < url.length; i++) {
    const ch = url.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/** Drops expired and malformed entries and keeps the newest `MAX_HANDLED_LINKS`. */
export function pruneHandledLinks(entries: unknown, now: number): HandledLink[] {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter(
      (e): e is HandledLink =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as HandledLink).f === 'string' &&
        typeof (e as HandledLink).t === 'number' &&
        now - (e as HandledLink).t < HANDLED_LINK_TTL_MS &&
        (e as HandledLink).t <= now
    )
    .sort((a, b) => b.t - a.t)
    .slice(0, MAX_HANDLED_LINKS);
}

async function readHandled(now: number): Promise<HandledLink[]> {
  try {
    const raw = await AsyncStorage.getItem(HANDLED_RECOVERY_LINKS_KEY);
    return pruneHandledLinks(raw ? JSON.parse(raw) : [], now);
  } catch {
    return [];
  }
}

/** True when this link was handled before (and has not expired from the list). */
export async function wasRecoveryLinkHandled(fingerprint: string, now = Date.now()): Promise<boolean> {
  return (await readHandled(now)).some((e) => e.f === fingerprint);
}

/** Records a link as handled. Best effort: a storage failure only loses the memory. */
export async function markRecoveryLinkHandled(fingerprint: string, now = Date.now()): Promise<void> {
  const kept = (await readHandled(now)).filter((e) => e.f !== fingerprint);
  const next = pruneHandledLinks([{ f: fingerprint, t: now }, ...kept], now);
  try {
    await AsyncStorage.setItem(HANDLED_RECOVERY_LINKS_KEY, JSON.stringify(next));
  } catch {
    // Best effort.
  }
}
