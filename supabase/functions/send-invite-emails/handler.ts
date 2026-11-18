/**
 * send-invite-emails (D-143): the logic, with no Deno or npm imports so Jest and tsc check it.
 * `index.ts` wires it to Supabase and Resend.
 *
 * The caller's own session makes the invites (`create_email_invites` runs as them, so the
 * database checks the role ladder and the open-invite cap). Each address then gets an email with
 * its join link. An invite whose email could not be sent is revoked, so it neither lingers nor
 * counts toward the cap, and the caller is told which addresses failed.
 */

export const MAX_EMAILS = 20;
const ROLES = ['owner', 'scorer', 'viewer'] as const;
type Role = (typeof ROLES)[number];
const ROLE_WORDS: Record<Role, string> = { owner: 'an owner', scorer: 'a scorer', viewer: 'a viewer' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CreatedInvite = { id: string; code: string; email: string };
export type DbError = { code?: string; message?: string };

export type InviteDeps = {
  createInvites: (args: {
    leagueId: string;
    role: Role;
    emails: string[];
  }) => Promise<{ data: CreatedInvite[] | null; error: DbError | null }>;
  revokeInvite: (inviteId: string) => Promise<unknown>;
  leagueName: (leagueId: string) => Promise<string | null>;
  inviterName: () => Promise<string | null>;
  sendEmail: (message: EmailMessage) => Promise<boolean>;
};

export type EmailMessage = { to: string; subject: string; html: string; text: string };

export type SendResult = { email: string; status: 'sent' | 'failed' };
export type HandlerResponse =
  | { status: 200; body: { results: SendResult[] } }
  | { status: 400 | 403 | 500; body: { error: string } };

/** What the database's refusals mean to the person sending. Anything else is the generic text. */
function refusal(error: DbError): HandlerResponse {
  const message = error.message ?? '';
  if (error.code === '42501') return { status: 403, body: { error: "You can't send that invite." } };
  if (error.code === '22023') {
    if (message.startsWith('you may have at most')) {
      return { status: 400, body: { error: 'You can have at most 20 open invites. Revoke one you no longer need first.' } };
    }
    if (message.endsWith('is not an email address')) {
      return { status: 400, body: { error: 'One of those is not an email address.' } };
    }
    if (message.startsWith('at most 20 email')) {
      return { status: 400, body: { error: `Send to at most ${MAX_EMAILS} addresses at a time.` } };
    }
  }
  return { status: 500, body: { error: 'Could not send the invites. Please try again.' } };
}

/** Escapes text for an HTML email body. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The join link a code opens: `<app>/join?code=CODE`. */
export function joinLink(appUrl: string, code: string): string {
  return `${appUrl.replace(/\/+$/, '')}/join?code=${encodeURIComponent(code)}`;
}

/** The invite email for one address. */
export function inviteEmail(args: {
  to: string;
  leagueName: string;
  inviterName: string | null;
  role: Role;
  link: string;
}): EmailMessage {
  const who = args.inviterName?.trim() || 'Someone';
  const intro = `${who} invited you to join ${args.leagueName} on MLLB as ${ROLE_WORDS[args.role]}.`;
  const onlyYou = `This link is just for ${args.to}. If you don't have an account yet, create one with this email address (or continue with Google or GitHub using it).`;
  const expiry = 'The invite expires in 14 days.';
  const text = `${intro}\n\nJoin the league: ${args.link}\n\n${onlyYou}\n${expiry}\n`;
  const html = [
    `<p>${escapeHtml(intro)}</p>`,
    `<p><a href="${escapeHtml(args.link)}">Join ${escapeHtml(args.leagueName)}</a></p>`,
    `<p>${escapeHtml(onlyYou)}<br>${escapeHtml(expiry)}</p>`,
  ].join('\n');
  return { to: args.to, subject: `Join ${args.leagueName} on MLLB`, html, text };
}

type Body = { leagueId: string; role: Role; emails: string[] };

/** The request body, or why it is not one. */
export function parseBody(raw: unknown): Body | { error: string } {
  const b = raw as Partial<Record<keyof Body, unknown>> | null;
  if (!b || typeof b !== 'object') return { error: 'Invalid request.' };
  if (typeof b.leagueId !== 'string' || !UUID.test(b.leagueId)) return { error: 'Invalid request.' };
  if (typeof b.role !== 'string' || !(ROLES as readonly string[]).includes(b.role)) return { error: 'Choose a role.' };
  if (!Array.isArray(b.emails) || b.emails.some((e) => typeof e !== 'string')) return { error: 'Invalid request.' };
  const emails = b.emails as string[];
  if (emails.length === 0) return { error: 'Enter at least one email address.' };
  if (emails.length > MAX_EMAILS) return { error: `Send to at most ${MAX_EMAILS} addresses at a time.` };
  return { leagueId: b.leagueId, role: b.role as Role, emails };
}

export async function handleSendInvites(raw: unknown, deps: InviteDeps, appUrl: string): Promise<HandlerResponse> {
  const body = parseBody(raw);
  if ('error' in body) return { status: 400, body: { error: body.error } };

  const created = await deps.createInvites(body);
  if (created.error || !created.data) return refusal(created.error ?? {});

  const [leagueName, inviterName] = await Promise.all([deps.leagueName(body.leagueId), deps.inviterName()]);
  const results: SendResult[] = [];
  for (const invite of created.data) {
    let sent = false;
    try {
      sent = await deps.sendEmail(
        inviteEmail({
          to: invite.email,
          leagueName: leagueName ?? 'a league',
          inviterName,
          role: body.role,
          link: joinLink(appUrl, invite.code),
        })
      );
    } catch {
      sent = false;
    }
    if (!sent) await deps.revokeInvite(invite.id).catch(() => undefined);
    results.push({ email: invite.email, status: sent ? 'sent' : 'failed' });
  }
  return { status: 200, body: { results } };
}

/** Sends through Resend's HTTP API. True when Resend accepted the email. */
export function resendSender(fetchFn: typeof fetch, apiKey: string, from: string) {
  return async (message: EmailMessage): Promise<boolean> => {
    const response = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [message.to], subject: message.subject, html: message.html, text: message.text }),
    });
    return response.ok;
  };
}
