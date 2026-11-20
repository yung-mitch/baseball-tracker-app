import { Platform } from 'react-native';

/**
 * Join links and email lists for invites (D-143). A join link is `<web app>/join?code=CODE`; it
 * is what the QR code holds and what invite emails link to. It always points at the web app, even
 * from a native build (native deep links are not set up yet, D-135).
 */

/** The web app's address: EXPO_PUBLIC_WEB_URL when set, else this page's origin on web. */
export function appWebUrl(): string | null {
  const configured = process.env.EXPO_PUBLIC_WEB_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return null;
}

/** The join link for a code, or null when the web app's address is not known. */
export function joinUrl(code: string, base: string | null = appWebUrl()): string | null {
  if (!base) return null;
  return `${base}/join?code=${encodeURIComponent(code)}`;
}

/**
 * Whether "Invite by email" is switched on for this build (D-149): EXPO_PUBLIC_EMAIL_INVITES=on.
 * Off by default, because sending needs a verified email domain and the deployed function; until
 * then the card shows UNAVAILABLE_EMAIL_INVITES_TEXT and its inputs are disabled.
 */
export function emailInvitesEnabled(): boolean {
  return process.env.EXPO_PUBLIC_EMAIL_INVITES?.trim().toLowerCase() === 'on';
}

export const UNAVAILABLE_EMAIL_INVITES_TEXT =
  "Email invites aren't available in this test version yet. Share a code, link or QR code instead.";

/** At most this many addresses per send (create_email_invites' limit). */
export const MAX_INVITE_EMAILS = 20;

const SCANNED_CODE = /^[A-Z0-9]{4,16}$/;

/**
 * The invite code in a scanned QR code (D-145): a join link's `code` (from any host, since a QR
 * code made by another copy of the app may name another web address), or a bare code. Anything
 * else, such as a link to another site, is not an invite and gives null.
 */
export function inviteCodeFromScan(data: string): string | null {
  const text = data.trim();
  let candidate: string | null = text;
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    try {
      const url = new URL(text);
      candidate = url.pathname.replace(/\/+$/, '').endsWith('/join') ? url.searchParams.get('code') : null;
    } catch {
      candidate = null;
    }
  }
  const code = candidate?.trim().toUpperCase() ?? '';
  return SCANNED_CODE.test(code) ? code : null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Addresses typed or pasted into the invite box: split on commas, semicolons, spaces and new
 * lines; trimmed, lower-cased, duplicates dropped. "Name <a@b.co>" keeps the address. Anything
 * that is not an address is returned in `invalid`, as typed.
 */
export function parseEmailList(text: string): { emails: string[]; invalid: string[] } {
  const emails: string[] = [];
  const invalid: string[] = [];
  const pieces = text
    .replace(/<([^>]*)>/g, ' $1 ')
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  for (const piece of pieces) {
    // A display name next to an address ("Pat <pat@x.io>") leaves word pieces: skip them.
    if (!piece.includes('@')) {
      if (!/[<>]/.test(text)) invalid.push(piece);
      continue;
    }
    const email = piece.toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) invalid.push(piece);
    else if (!emails.includes(email)) emails.push(email);
  }
  return { emails, invalid };
}

/** The message shared with a join link. */
export function inviteLinkShareMessage(leagueName: string, code: string, link: string | null): string {
  return link
    ? `Join ${leagueName} on MLLB: ${link} (or enter code ${code})`
    : `Join ${leagueName} on MLLB with code ${code}`;
}
