import {
  canRevokeInvite,
  DEFAULT_EXPIRY_DAYS,
  DEFAULT_MAX_USES,
  expiryInterval,
  INVITE_EXPIRY_DAYS,
  inviteErrorMessage,
  inviteExpiryText,
  inviteShareMessage,
  inviteStatus,
  inviteUsesText,
  parseMaxUses,
  type InviteRow,
} from '@/lib/invites';
import type { Caller } from '@/lib/members';
import { computePermissions } from '@/lib/permissions';
import { PERSONAS, makeLeague } from '@/test/personas';

// permissions.ts imports the league context, and through it the Supabase client.
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const NOW = new Date('2026-10-23T12:00:00Z');

const invite = (overrides: Partial<InviteRow> = {}): InviteRow => ({
  id: 'i1',
  league_id: 'L',
  code: 'ABCD2345',
  role: 'viewer',
  created_by: 'someone',
  created_by_name: 'Someone',
  expires_at: '2026-10-30T12:00:00Z',
  max_uses: 5,
  use_count: 0,
  revoked_at: null,
  created_at: '2026-10-20T12:00:00Z',
  ...overrides,
});

describe('inviteStatus', () => {
  it('is active while unrevoked, unexpired and not used up', () => {
    expect(inviteStatus(invite(), NOW)).toBe('active');
    expect(inviteStatus(invite({ use_count: 4 }), NOW)).toBe('active');
  });

  it('is used up at max uses', () => {
    expect(inviteStatus(invite({ use_count: 5 }), NOW)).toBe('used up');
  });

  it('is expired at or after expires_at', () => {
    expect(inviteStatus(invite({ expires_at: '2026-10-23T12:00:00Z' }), NOW)).toBe('expired');
  });

  it('puts revoked before expired before used up', () => {
    const all = { revoked_at: '2026-10-21T00:00:00Z', expires_at: '2026-10-22T00:00:00Z', use_count: 5 };
    expect(inviteStatus(invite(all), NOW)).toBe('revoked');
    expect(inviteStatus(invite({ ...all, revoked_at: null }), NOW)).toBe('expired');
  });
});

describe('expiry and uses', () => {
  it('offers 1, 7, 14, 30 and 90 days, default 14', () => {
    expect(INVITE_EXPIRY_DAYS).toEqual([1, 7, 14, 30, 90]);
    expect(DEFAULT_EXPIRY_DAYS).toBe(14);
  });

  it('defaults to a single use, like create_invite', () => {
    expect(DEFAULT_MAX_USES).toBe(1);
  });

  it('formats a Postgres interval', () => {
    expect(expiryInterval(7)).toBe('7 days');
    expect(expiryInterval(1)).toBe('1 days');
  });
});

describe('parseMaxUses', () => {
  it('accepts whole numbers from 1 to 500', () => {
    expect(parseMaxUses(' 1 ')).toEqual({ value: 1 });
    expect(parseMaxUses('500')).toEqual({ value: 500 });
  });

  it('rejects anything else', () => {
    for (const text of ['', '0', '501', '2.5', 'abc', '-3']) {
      expect(parseMaxUses(text)).toEqual({ error: 'Max uses must be a whole number from 1 to 500.' });
    }
  });
});

describe('inviteShareMessage', () => {
  it('names the league and code', () => {
    expect(inviteShareMessage('Sunday League', 'ABCD2345')).toBe(
      'Join Sunday League on MLLB with code ABCD2345'
    );
  });
});

describe('the invite ladder (issuableRoles)', () => {
  const roles = (persona: keyof typeof PERSONAS) =>
    computePermissions(
      makeLeague({ id: 'L', role: PERSONAS[persona].role }),
      PERSONAS[persona].isSuperAdmin
    ).issuableRoles;

  it('offers each role its own level and below', () => {
    expect(roles('owner')).toEqual(['owner', 'scorer', 'viewer']);
    expect(roles('originalOwner')).toEqual(['owner', 'scorer', 'viewer']);
    expect(roles('superAdmin')).toEqual(['owner', 'scorer', 'viewer']);
    expect(roles('scorer')).toEqual(['scorer', 'viewer']);
    expect(roles('viewer')).toEqual(['viewer']);
  });
});

describe('inviteErrorMessage', () => {
  it('explains the open-invite limit (22023)', () => {
    expect(
      inviteErrorMessage({ code: '22023', message: 'you may have at most 20 open invites' }, 'fallback')
    ).toBe('You can have at most 20 open invites. Revoke one you no longer need first.');
  });

  it('says not allowed for a role above the caller (42501)', () => {
    expect(
      inviteErrorMessage({ code: '42501', message: 'not allowed to create a owner invite here' }, 'fallback')
    ).toBe("You don't have permission to do that.");
  });

  it('falls back, never showing raw text', () => {
    expect(inviteErrorMessage({ code: '22023', message: 'raw other' }, 'fallback')).toBe('fallback');
    expect(inviteErrorMessage(new Error('offline'), 'fallback')).toBe('fallback');
  });
});

describe('canRevokeInvite', () => {
  const caller = (persona: keyof typeof PERSONAS): Caller => ({
    userId: 'me',
    isSuperAdmin: PERSONAS[persona].isSuperAdmin,
    league: makeLeague({ id: 'L', role: PERSONAS[persona].role }),
  });

  it('allows the creator, whatever their role', () => {
    expect(canRevokeInvite(caller('viewer'), invite({ created_by: 'me' }))).toBe(true);
    expect(canRevokeInvite(caller('scorer'), invite({ created_by: 'me' }))).toBe(true);
  });

  it("allows owners and super admins to revoke anyone's invite", () => {
    expect(canRevokeInvite(caller('owner'), invite())).toBe(true);
    expect(canRevokeInvite(caller('originalOwner'), invite())).toBe(true);
    expect(canRevokeInvite(caller('superAdmin'), invite())).toBe(true);
  });

  it("refuses a scorer or viewer revoking someone else's invite", () => {
    expect(canRevokeInvite(caller('scorer'), invite())).toBe(false);
    expect(canRevokeInvite(caller('viewer'), invite())).toBe(false);
    expect(canRevokeInvite(caller('viewer'), invite({ created_by: null }))).toBe(false);
  });
});

describe('inviteExpiryText', () => {
  it('counts whole days left', () => {
    expect(inviteExpiryText(invite({ expires_at: '2026-10-30T12:00:00Z' }), NOW)).toBe('Expires in 7 days');
    expect(inviteExpiryText(invite({ expires_at: '2026-10-24T18:00:00Z' }), NOW)).toBe('Expires in 1 day');
    expect(inviteExpiryText(invite({ expires_at: '2026-10-23T13:00:00Z' }), NOW)).toBe(
      'Expires in under a day'
    );
    expect(inviteExpiryText(invite({ expires_at: '2026-10-23T12:00:00Z' }), NOW)).toBe('Expired');
  });
});

describe('inviteUsesText', () => {
  it('reads as uses out of max', () => {
    expect(inviteUsesText(invite({ use_count: 2, max_uses: 5 }))).toBe('2 of 5 uses');
    expect(inviteUsesText(invite({ use_count: 0, max_uses: 1 }))).toBe('0 of 1 use');
  });
});
