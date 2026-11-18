import {
  escapeHtml,
  handleSendInvites,
  inviteEmail,
  joinLink,
  parseBody,
  resendSender,
  type InviteDeps,
} from '../handler';

const LEAGUE = '11111111-2222-3333-4444-555555555555';
const APP = 'https://mllb.example.com/';

function deps(over: Partial<InviteDeps> = {}): InviteDeps & { sent: string[]; revoked: string[] } {
  const sent: string[] = [];
  const revoked: string[] = [];
  return {
    sent,
    revoked,
    createInvites: async ({ emails }) => ({
      data: emails.map((email, i) => ({ id: `i${i}`, code: `CODE000${i}`, email: email.toLowerCase() })),
      error: null,
    }),
    revokeInvite: async (id) => void revoked.push(id),
    leagueName: async () => 'Sunday League',
    inviterName: async () => 'Pat Coach',
    sendEmail: async (m) => {
      sent.push(m.to);
      return true;
    },
    ...over,
  };
}

describe('parseBody', () => {
  it('takes a league, a role and 1 to 20 addresses', () => {
    expect(parseBody({ leagueId: LEAGUE, role: 'viewer', emails: ['a@x.io'] })).toEqual({
      leagueId: LEAGUE,
      role: 'viewer',
      emails: ['a@x.io'],
    });
  });

  it.each([
    [null, 'Invalid request.'],
    [{ leagueId: 'nope', role: 'viewer', emails: ['a@x.io'] }, 'Invalid request.'],
    [{ leagueId: LEAGUE, role: 'admin', emails: ['a@x.io'] }, 'Choose a role.'],
    [{ leagueId: LEAGUE, role: 'viewer', emails: [] }, 'Enter at least one email address.'],
    [{ leagueId: LEAGUE, role: 'viewer', emails: [1] }, 'Invalid request.'],
    [{ leagueId: LEAGUE, role: 'viewer', emails: Array(21).fill('a@x.io') }, 'Send to at most 20 addresses at a time.'],
  ])('refuses %j', (raw, error) => {
    expect(parseBody(raw)).toEqual({ error });
  });
});

describe('the email', () => {
  it('links to /join with the code, whatever the trailing slash', () => {
    expect(joinLink(APP, 'AB CD')).toBe('https://mllb.example.com/join?code=AB%20CD');
    expect(joinLink('https://x.io', 'K')).toBe('https://x.io/join?code=K');
  });

  it('names the league, the inviter, the role and the one address it works for', () => {
    const m = inviteEmail({ to: 'pat@x.io', leagueName: 'Sunday League', inviterName: 'Sam', role: 'scorer', link: 'L' });
    expect(m.subject).toBe('Join Sunday League on MLLB');
    expect(m.text).toContain('Sam invited you to join Sunday League on MLLB as a scorer.');
    expect(m.text).toContain('Join the league: L');
    expect(m.text).toContain('just for pat@x.io');
  });

  it('escapes names in the HTML and falls back to "Someone"', () => {
    const m = inviteEmail({ to: 'a@x.io', leagueName: '<b>Bad</b>', inviterName: '  ', role: 'viewer', link: 'https://x/?a=1&b=2' });
    expect(m.html).not.toContain('<b>Bad</b>');
    expect(m.html).toContain('&lt;b&gt;Bad&lt;/b&gt;');
    expect(m.html).toContain('href="https://x/?a=1&amp;b=2"');
    expect(m.text).toContain('Someone invited you');
    expect(escapeHtml(`"'`)).toBe('&quot;&#39;');
  });
});

describe('handleSendInvites', () => {
  it('creates the invites as the caller and emails each one', async () => {
    const d = deps();
    const create = jest.spyOn(d, 'createInvites');
    const res = await handleSendInvites({ leagueId: LEAGUE, role: 'viewer', emails: ['A@x.io', 'b@x.io'] }, d, APP);

    expect(create).toHaveBeenCalledWith({ leagueId: LEAGUE, role: 'viewer', emails: ['A@x.io', 'b@x.io'] });
    expect(res).toEqual({
      status: 200,
      body: { results: [{ email: 'a@x.io', status: 'sent' }, { email: 'b@x.io', status: 'sent' }] },
    });
    expect(d.sent).toEqual(['a@x.io', 'b@x.io']);
    expect(d.revoked).toEqual([]);
  });

  it('revokes an invite whose email failed, and says which', async () => {
    const d = deps({
      sendEmail: async (m) => {
        if (m.to === 'b@x.io') throw new Error('network');
        return m.to !== 'c@x.io';
      },
    });
    const res = await handleSendInvites({ leagueId: LEAGUE, role: 'viewer', emails: ['a@x.io', 'b@x.io', 'c@x.io'] }, d, APP);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [
        { email: 'a@x.io', status: 'sent' },
        { email: 'b@x.io', status: 'failed' },
        { email: 'c@x.io', status: 'failed' },
      ],
    });
    expect(d.revoked).toEqual(['i1', 'i2']);
  });

  it.each([
    [{ code: '42501', message: 'not allowed' }, 403, "You can't send that invite."],
    [{ code: '22023', message: 'you may have at most 20 open invites' }, 400, 'You can have at most 20 open invites. Revoke one you no longer need first.'],
    [{ code: '22023', message: 'x is not an email address' }, 400, 'One of those is not an email address.'],
    [{ code: 'XX000', message: 'boom with internal detail' }, 500, 'Could not send the invites. Please try again.'],
  ])('turns a refusal %j into %i with fixed text', async (error, status, text) => {
    const d = deps({ createInvites: async () => ({ data: null, error }) });
    const res = await handleSendInvites({ leagueId: LEAGUE, role: 'viewer', emails: ['a@x.io'] }, d, APP);
    expect(res).toEqual({ status, body: { error: text } });
    expect(d.sent).toEqual([]);
  });

  it('refuses a bad body before touching the database', async () => {
    const d = deps();
    const create = jest.spyOn(d, 'createInvites');
    const res = await handleSendInvites({ role: 'viewer' }, d, APP);
    expect(res.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('resendSender', () => {
  it('posts one email to Resend with the key and reports whether it was accepted', async () => {
    const fetchFn = jest.fn().mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false });
    const send = resendSender(fetchFn as unknown as typeof fetch, 'key', 'MLLB <no-reply@x.io>');
    const message = { to: 'a@x.io', subject: 'S', html: 'H', text: 'T' };

    await expect(send(message)).resolves.toBe(true);
    await expect(send(message)).resolves.toBe(false);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.Authorization).toBe('Bearer key');
    expect(JSON.parse(init.body)).toEqual({ from: 'MLLB <no-reply@x.io>', to: ['a@x.io'], subject: 'S', html: 'H', text: 'T' });
  });
});
