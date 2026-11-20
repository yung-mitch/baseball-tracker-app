import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { Share } from 'react-native';

import InvitesScreen from '@/app/(tabs)/settings/invites';
import { useSession } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import { FriendlyError } from '@/lib/friendly-error';
import { UNAVAILABLE_EMAIL_INVITES_TEXT } from '@/lib/invite-links';
import type { InviteRow } from '@/lib/invites';
import { useCreateInvite, useInvites, useRevokeInvite, useSendInviteEmails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { leagueContext, type PersonaName } from '@/test/personas';
import { choose, openSelect } from '@/test/select-field';

const mockBack = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: mockBack, replace: mockReplace, canGoBack: () => true }),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/confirm', () => ({
  confirmDestructive: jest.fn((_options: unknown, onConfirm: () => void) => onConfirm()),
}));
jest.mock('@/lib/league-api', () => ({
  useInvites: jest.fn(),
  useCreateInvite: jest.fn(),
  useRevokeInvite: jest.fn(),
  useSendInviteEmails: jest.fn(),
}));

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

const future = '2099-01-01T00:00:00Z';
const past = '2000-01-01T00:00:00Z';
const invite = (overrides: Partial<InviteRow>): InviteRow => ({
  id: 'i',
  league_id: 'L',
  code: 'CODE0000',
  role: 'viewer',
  created_by: 'c1',
  created_by_name: 'Cara Creator',
  expires_at: future,
  max_uses: 5,
  use_count: 0,
  revoked_at: null,
  created_at: '2026-10-20T00:00:00Z',
  ...overrides,
});
const INVITES: InviteRow[] = [
  invite({ id: 'i-active', code: 'ACTIVE22' }),
  invite({ id: 'i-mine', code: 'MINE2222', created_by: 'me', role: 'scorer' }),
  invite({ id: 'i-expired', code: 'EXPIRED2', expires_at: past }),
  invite({ id: 'i-used', code: 'USEDUP22', use_count: 5 }),
  invite({ id: 'i-revoked', code: 'REVOKED2', revoked_at: past }),
];

const createInvite = jest.fn();
const sendEmails = jest.fn();
const revokeMutate = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  as('owner');
  (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'me' } } });
  createInvite.mockResolvedValue({ id: 'new', code: 'NEWC0DE9' });
  (useInvites as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: INVITES,
    refetch: jest.fn(),
  });
  (useCreateInvite as jest.Mock).mockReturnValue({ mutateAsync: createInvite, isPending: false });
  (useSendInviteEmails as jest.Mock).mockReturnValue({ mutateAsync: sendEmails, isPending: false });
  (useRevokeInvite as jest.Mock).mockReturnValue({
    mutate: revokeMutate,
    isPending: false,
    isError: false,
    error: null,
  });
});

describe('InvitesScreen', () => {
  it('lists statuses and offers an owner Revoke on every active invite', async () => {
    const ui = await render(<InvitesScreen />);

    for (const status of ['expired', 'used up', 'revoked']) expect(ui.getByText(status)).toBeTruthy();
    expect(ui.getAllByText('active')).toHaveLength(2);
    expect(ui.getByLabelText('Revoke ACTIVE22')).toBeTruthy();
    expect(ui.getByLabelText('Revoke MINE2222')).toBeTruthy();
    expect(ui.queryByLabelText('Revoke EXPIRED2')).toBeNull();
    expect(ui.queryByLabelText('Revoke REVOKED2')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Revoke ACTIVE22'));
    expect(confirmDestructive).toHaveBeenCalled();
    expect(revokeMutate).toHaveBeenCalledWith('i-active');
  });

  it('lets a scorer revoke only their own invites', async () => {
    as('scorer');
    const ui = await render(<InvitesScreen />);

    expect(ui.getByLabelText('Revoke MINE2222')).toBeTruthy();
    expect(ui.queryByLabelText('Revoke ACTIVE22')).toBeNull();
  });

  it('creates an invite, then copies and shares the code', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    const ui = await render(<InvitesScreen />);

    await fireEvent.press(ui.getByLabelText('New invite'));
    // No scope or team choice: an invite is for the league.
    expect(ui.queryByLabelText('Scope')).toBeNull();

    // A role must be chosen.
    await fireEvent.press(ui.getByLabelText('Create invite'));
    expect(ui.getByText('Choose a role.')).toBeTruthy();

    await choose(ui, 'Role', 'Role Scorer');
    await fireEvent.changeText(ui.getByLabelText('Max uses'), '3');
    await choose(ui, 'Expires in', 'Expires in 30 days');
    await fireEvent.press(ui.getByLabelText('Create invite'));

    await waitFor(() =>
      expect(createInvite).toHaveBeenCalledWith({ role: 'scorer', maxUses: 3, expiresIn: '30 days' })
    );
    expect(await ui.findByLabelText('Invite code NEWC0DE9')).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Copy'));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('NEWC0DE9'));
    expect(await ui.findByLabelText('Copied')).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Share'));
    await waitFor(() =>
      expect(share).toHaveBeenCalledWith({ message: 'Join Sunday League on MLLB with code NEWC0DE9' })
    );
  });

  it.each([
    ['originalOwner', ['Owner', 'Scorer', 'Viewer']],
    ['owner', ['Owner', 'Scorer', 'Viewer']],
    ['superAdmin', ['Owner', 'Scorer', 'Viewer']],
    ['scorer', ['Scorer', 'Viewer']],
  ] as const)('offers a %s exactly the roles %j', async (persona, roles) => {
    as(persona);
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await openSelect(ui, 'Role');

    for (const role of ['Owner', 'Scorer', 'Viewer']) {
      if ((roles as readonly string[]).includes(role)) {
        expect(ui.getByLabelText(`Role ${role}`)).toBeTruthy();
      } else {
        expect(ui.queryByLabelText(`Role ${role}`)).toBeNull();
      }
    }
  });

  it('creates a viewer invite for a viewer without asking for a role', async () => {
    as('viewer');
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));

    expect(ui.queryByLabelText('Role Owner')).toBeNull();
    expect(ui.queryByLabelText('Role Scorer')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Create invite'));
    await waitFor(() =>
      expect(createInvite).toHaveBeenCalledWith({ role: 'viewer', maxUses: 1, expiresIn: '14 days' })
    );
  });

  it('says the code could not be copied, and keeps it selectable', async () => {
    (Clipboard.setStringAsync as jest.Mock).mockRejectedValueOnce(new Error('denied'));
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await choose(ui, 'Role', 'Role Viewer');
    await fireEvent.press(ui.getByLabelText('Create invite'));
    await ui.findByLabelText('Invite code NEWC0DE9');

    await fireEvent.press(ui.getByLabelText('Copy'));
    expect(await ui.findByText("Couldn't copy. Long-press the code to select it.")).toBeTruthy();
    expect(ui.queryByLabelText('Copied')).toBeNull();
    expect(ui.getByLabelText('Invite code NEWC0DE9').props.selectable).toBe(true);
  });

  it('validates max uses', async () => {
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await choose(ui, 'Role', 'Role Viewer');
    await fireEvent.changeText(ui.getByLabelText('Max uses'), '0');
    await fireEvent.press(ui.getByLabelText('Create invite'));

    expect(ui.getByText('Max uses must be a whole number from 1 to 500.')).toBeTruthy();
    expect(createInvite).not.toHaveBeenCalled();
  });

  it('shows a create error in friendly text', async () => {
    createInvite.mockRejectedValue({ code: '42501', message: 'not allowed' });
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await choose(ui, 'Role', 'Role Viewer');
    await fireEvent.press(ui.getByLabelText('Create invite'));

    expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();
  });

  it('tells the person when they have too many open invites', async () => {
    createInvite.mockRejectedValue({ code: '22023', message: 'you may have at most 20 open invites' });
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await choose(ui, 'Role', 'Role Viewer');
    await fireEvent.press(ui.getByLabelText('Create invite'));

    expect(await ui.findByText(/at most 20 open invites/)).toBeTruthy();
  });

  describe('invite by email', () => {
    beforeEach(() => {
      process.env.EXPO_PUBLIC_EMAIL_INVITES = 'on';
    });
    afterEach(() => {
      delete process.env.EXPO_PUBLIC_EMAIL_INVITES;
    });

    it('sends each address once with the chosen role and lists the outcome', async () => {
      sendEmails.mockResolvedValue([
        { email: 'pat@x.io', status: 'sent' },
        { email: 'sam@x.io', status: 'failed' },
      ]);
      const ui = await render(<InvitesScreen />);

      await fireEvent.changeText(ui.getByLabelText('Email addresses'), 'Pat@x.io, sam@x.io\npat@x.io');
      await fireEvent.press(ui.getByLabelText('Send invites'));
      expect(ui.getByText('Choose a role.')).toBeTruthy();
      expect(sendEmails).not.toHaveBeenCalled();

      await choose(ui, 'Role for these invites', 'Role for these invites Viewer');
      await fireEvent.press(ui.getByLabelText('Send invites'));

      await waitFor(() => expect(sendEmails).toHaveBeenCalledWith({ role: 'viewer', emails: ['pat@x.io', 'sam@x.io'] }));
      expect(await ui.findByText('Sent to pat@x.io.')).toBeTruthy();
      expect(ui.getByText("Couldn't send to sam@x.io. Check the addresses and try again.")).toBeTruthy();
      // What failed stays in the box to send again.
      expect(ui.getByLabelText('Email addresses').props.value).toBe('sam@x.io');
    });

    it('names what is not an address and sends nothing', async () => {
      const ui = await render(<InvitesScreen />);
      await fireEvent.changeText(ui.getByLabelText('Email addresses'), 'pat@x.io, nope');
      await fireEvent.press(ui.getByLabelText('Send invites'));
      expect(ui.getByText('Not an email address: nope')).toBeTruthy();
      expect(sendEmails).not.toHaveBeenCalled();
    });

    it('needs an address', async () => {
      const ui = await render(<InvitesScreen />);
      await fireEvent.press(ui.getByLabelText('Send invites'));
      expect(ui.getByText('Enter at least one email address.')).toBeTruthy();
    });

    it("shows the function's fixed text when it refuses", async () => {
      sendEmails.mockRejectedValue(new FriendlyError("You can't send that invite."));
      as('viewer');
      const ui = await render(<InvitesScreen />);
      // A viewer has one role to give: no role choice.
      expect(ui.queryByLabelText(/^Role for these invites/)).toBeNull();
      await fireEvent.changeText(ui.getByLabelText('Email addresses'), 'pat@x.io');
      await fireEvent.press(ui.getByLabelText('Send invites'));
      expect(await ui.findByText("You can't send that invite.")).toBeTruthy();
    });
  });

  it('says email invites are unavailable and disables the whole card until switched on (D-149)', async () => {
    const ui = await render(<InvitesScreen />);
    expect(ui.getByText(UNAVAILABLE_EMAIL_INVITES_TEXT)).toBeTruthy();
    expect(ui.getByLabelText('Email addresses').props.editable).toBe(false);
    expect(ui.getByLabelText(/^Role for these invites/).props.accessibilityState.disabled).toBe(true);
    expect(ui.getByLabelText('Send invites').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(ui.getByLabelText('Send invites'));
    expect(sendEmails).not.toHaveBeenCalled();
  });

  it('shows a way back when there is no active league', async () => {
    (useLeague as jest.Mock).mockReturnValue({ ...leagueContext('viewer'), activeLeague: null });
    const ui = await render(<InvitesScreen />);

    expect(ui.getByText("You can't manage invites")).toBeTruthy();
    expect(ui.getByLabelText('Back to settings')).toBeTruthy();
  });
});
