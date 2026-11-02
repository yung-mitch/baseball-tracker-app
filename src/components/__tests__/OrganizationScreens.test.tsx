import { fireEvent, render, waitFor } from '@testing-library/react-native';

import OrganizationBillingScreen from '@/app/(tabs)/settings/organization/billing';
import CreateOrganizationScreen from '@/app/(tabs)/settings/organization/create';
import OrganizationScreen from '@/app/(tabs)/settings/organization/index';
import OrganizationInvitesScreen from '@/app/(tabs)/settings/organization/invites';
import OrganizationMembersScreen from '@/app/(tabs)/settings/organization/members';
import NewLeagueScreen from '@/app/(tabs)/settings/organization/new-league';
import SettingsScreen from '@/app/(tabs)/settings/index';
import { useSession } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import type { InviteRow } from '@/lib/invites';
import { useLeague } from '@/lib/league-context';
import type { OrganizationMember } from '@/lib/memberships';
import {
  createLeagueInOrganization,
  createOrganization,
  useChangeOrgMember,
  useCreateOrgInvite,
  useOrganizationAccount,
  useOrganizationMembers,
  useOrgInvites,
  useRevokeOrgInvite,
  useUpdateOrganizationAccount,
} from '@/lib/organization-api';
import { leagueContext, mixedContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    dismissTo: mockDismissTo,
    back: mockBack,
    replace: mockReplace,
    canGoBack: () => true,
  }),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/confirm', () => ({
  confirmDestructive: jest.fn((_options: unknown, onConfirm: () => void) => onConfirm()),
}));
jest.mock('@/lib/league-api', () => ({
  useMyProfile: () => ({ data: { displayName: 'Ann' }, isError: false, refetch: jest.fn() }),
  useUpdateMyProfile: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
jest.mock('@/lib/organization-api', () => ({
  createOrganization: jest.fn(),
  createLeagueInOrganization: jest.fn(),
  useOrganizationMembers: jest.fn(),
  useChangeOrgMember: jest.fn(),
  useOrgInvites: jest.fn(),
  useCreateOrgInvite: jest.fn(),
  useRevokeOrgInvite: jest.fn(),
  useOrganizationAccount: jest.fn(),
  useUpdateOrganizationAccount: jest.fn(),
}));

const refresh = jest.fn();
const setActiveLeague = jest.fn();
const setActiveOrganization = jest.fn();
const changeMutate = jest.fn();
const createInvite = jest.fn();
const revokeMutate = jest.fn();
const accountSave = jest.fn();

/** `useLeague()` for a persona, with the spies this file checks. */
function as(persona: PersonaName) {
  (useLeague as jest.Mock).mockReturnValue({
    ...leagueContext(persona),
    refresh,
    setActiveLeague,
    setActiveOrganization,
  });
}

function asMixed(org: 'og' | 'sh' | 'sp') {
  (useLeague as jest.Mock).mockReturnValue({
    ...mixedContext(org),
    refresh,
    setActiveLeague,
    setActiveOrganization,
  });
}

const orgMember = (
  id: string,
  name: string,
  role: OrganizationMember['role'],
  email: string | null = `${id}@x.io`
): OrganizationMember => ({ user_id: id, display_name: name, email, role });

const MEMBERS: OrganizationMember[] = [
  orgMember('o1', 'Olga Owner', 'owner'),
  orgMember('a1', 'Al Admin', 'admin'),
  orgMember('v1', 'Vic Viewer', 'viewer'),
];

const future = '2099-01-01T00:00:00Z';
const invite = (overrides: Partial<InviteRow>): InviteRow => ({
  id: 'i',
  league_id: null,
  organization_id: 'O',
  code: 'ORGCODE2',
  role: 'admin',
  team_id: null,
  team_name: null,
  created_by: 'other',
  created_by_name: 'Olga Owner',
  expires_at: future,
  max_uses: 5,
  use_count: 0,
  revoked_at: null,
  created_at: '2026-10-20T00:00:00Z',
  ...overrides,
});

function setMembers(data: OrganizationMember[] = MEMBERS) {
  (useOrganizationMembers as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data,
    refetch: jest.fn(),
  });
}

function setChange(overrides: object = {}) {
  (useChangeOrgMember as jest.Mock).mockReturnValue({
    mutate: changeMutate,
    isPending: false,
    isError: false,
    error: null,
    ...overrides,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  as('orgOwner');
  (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'me' } } });
  refresh.mockResolvedValue(undefined);
  setActiveLeague.mockResolvedValue(undefined);
  setActiveOrganization.mockResolvedValue(undefined);
  createInvite.mockResolvedValue({ id: 'new', code: 'NEWC0DE9' });
  accountSave.mockResolvedValue(undefined);
  setMembers();
  setChange();
  (useOrgInvites as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: [invite({ id: 'i-theirs', code: 'THEIRS22' }), invite({ id: 'i-mine', code: 'MINE2222', created_by: 'me' })],
    refetch: jest.fn(),
  });
  (useCreateOrgInvite as jest.Mock).mockReturnValue({ mutateAsync: createInvite, isPending: false });
  (useRevokeOrgInvite as jest.Mock).mockReturnValue({
    mutate: revokeMutate,
    isPending: false,
    isError: false,
    error: null,
  });
  (useOrganizationAccount as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: { contactName: 'Pat', email: null, notes: null, plan: 'free', status: 'active' },
    refetch: jest.fn(),
  });
  (useUpdateOrganizationAccount as jest.Mock).mockReturnValue({ mutateAsync: accountSave, isPending: false });
  (createOrganization as jest.Mock).mockResolvedValue('new-org');
  (createLeagueInOrganization as jest.Mock).mockResolvedValue('new-league');
});

// ---------------------------------------------------------------------------
// Organization screen
// ---------------------------------------------------------------------------

describe('OrganizationScreen', () => {
  it.each([
    // persona, add a league, invites, billing
    ['orgOwner', true, true, true],
    ['orgAdmin', true, true, false],
    ['orgViewer', false, false, false],
  ] as const)('as %s: addLeague=%s invites=%s billing=%s', async (persona, add, invites, billing) => {
    as(persona);
    const ui = await render(<OrganizationScreen />);

    expect(ui.getByText('Sunday Org')).toBeTruthy();
    // The leagues list is open to every organization role.
    expect(ui.getByText('Sunday League')).toBeTruthy();
    expect(ui.getByLabelText('Members')).toBeTruthy();
    expect(!!ui.queryByLabelText('Add a league')).toBe(add);
    expect(!!ui.queryByLabelText('Invites')).toBe(invites);
    expect(!!ui.queryByLabelText('Billing')).toBe(billing);
    // Anyone may start another organization.
    expect(ui.getByLabelText('Create an organization')).toBeTruthy();
  });

  it("shows the user's role in each league, and marks the active one", async () => {
    as('orgOwner');
    const ui = await render(<OrganizationScreen />);
    expect(ui.getByText('Commissioner')).toBeTruthy();
    expect(ui.getByText('Active')).toBeTruthy();
  });

  it('navigates to each part', async () => {
    const ui = await render(<OrganizationScreen />);

    await fireEvent.press(ui.getByLabelText('Add a league'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/organization/new-league');
    await fireEvent.press(ui.getByLabelText('Members'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/organization/members');
    await fireEvent.press(ui.getByLabelText('Invites'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/organization/invites');
    await fireEvent.press(ui.getByLabelText('Billing'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/organization/billing');
    await fireEvent.press(ui.getByLabelText('Create an organization'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/organization/create');
  });

  it.each(['commissioner', 'leagueAdmin', 'homeManager', 'viewer'] as const)(
    'gives league-only %s no Organization management',
    async (persona) => {
      as(persona);
      const ui = await render(<OrganizationScreen />);

      expect(ui.getByText("You're not a member of this organization")).toBeTruthy();
      expect(ui.queryByLabelText('Add a league')).toBeNull();
      expect(ui.queryByLabelText('Members')).toBeNull();
      expect(ui.queryByLabelText('Billing')).toBeNull();
    }
  );

  it('shows an organization with no league yet, to an owner who may add one', async () => {
    (useLeague as jest.Mock).mockReturnValue({
      ...leagueContext('orgOwner'),
      activeLeague: null,
      leaguesInActiveOrg: [],
    });
    const ui = await render(<OrganizationScreen />);
    expect(ui.getByText('This organization has no leagues yet.')).toBeTruthy();
    expect(ui.getByLabelText('Add a league')).toBeTruthy();
  });

  describe('the mixed user, per organization', () => {
    it('Ogdenville (owner): everything', async () => {
      asMixed('og');
      const ui = await render(<OrganizationScreen />);
      expect(ui.getAllByText('Ogdenville').length).toBeGreaterThan(0);
      expect(ui.getByText('Ogdenville League')).toBeTruthy();
      expect(ui.getByLabelText('Add a league')).toBeTruthy();
      expect(ui.getByLabelText('Invites')).toBeTruthy();
      expect(ui.getByLabelText('Billing')).toBeTruthy();
    });

    it.each(['sh', 'sp'] as const)('%s (no organization role): no Organization management', async (org) => {
      asMixed(org);
      const ui = await render(<OrganizationScreen />);
      expect(ui.getByText("You're not a member of this organization")).toBeTruthy();
      expect(ui.queryByLabelText('Billing')).toBeNull();
      expect(ui.queryByLabelText('Add a league')).toBeNull();
    });
  });
});

describe('SettingsScreen: Organization entry', () => {
  it('links to the Organization screen only with an organization role', async () => {
    as('orgViewer');
    let ui = await render(<SettingsScreen />);
    expect(ui.getByLabelText('Organization')).toBeTruthy();

    as('commissioner');
    ui = await render(<SettingsScreen />);
    expect(ui.queryByLabelText('Organization')).toBeNull();
  });

  it('follows the active organization of the mixed user', async () => {
    asMixed('og');
    let ui = await render(<SettingsScreen />);
    expect(ui.getByLabelText('Organization')).toBeTruthy();

    asMixed('sh');
    ui = await render(<SettingsScreen />);
    expect(ui.queryByLabelText('Organization')).toBeNull();
    // Starting an organization is always possible.
    expect(ui.getByLabelText('Create an organization')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

describe('OrganizationMembersScreen', () => {
  it('groups members by role and lets an owner change any role and remove anyone', async () => {
    const ui = await render(<OrganizationMembersScreen />);

    expect(ui.getByText('Owners')).toBeTruthy();
    expect(ui.getByText('Admins')).toBeTruthy();
    expect(ui.getByText('Viewers')).toBeTruthy();
    expect(ui.getByText('al@x.io'.replace('al', 'a1'))).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Role for Al Admin Viewer'));
    expect(changeMutate).toHaveBeenCalledWith({ kind: 'role', userId: 'a1', role: 'viewer' });

    await fireEvent.press(ui.getByLabelText('Role for Olga Owner Admin'));
    expect(changeMutate).toHaveBeenLastCalledWith({ kind: 'role', userId: 'o1', role: 'admin' });

    await fireEvent.press(ui.getByLabelText('Remove from organization: Vic Viewer'));
    expect(confirmDestructive).toHaveBeenCalled();
    expect(changeMutate).toHaveBeenLastCalledWith({ kind: 'remove', userId: 'v1' });
  });

  it('asks before granting owner, and grants only on confirm', async () => {
    const confirm = confirmDestructive as jest.Mock;
    confirm.mockImplementationOnce(() => {}); // Cancel.
    const ui = await render(<OrganizationMembersScreen />);

    await fireEvent.press(ui.getByLabelText('Role for Vic Viewer Owner'));
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Make Vic Viewer an owner?', confirmLabel: 'Make owner' }),
      expect.any(Function)
    );
    expect(changeMutate).not.toHaveBeenCalled();

    await fireEvent.press(ui.getByLabelText('Role for Vic Viewer Owner'));
    expect(changeMutate).toHaveBeenCalledWith({ kind: 'role', userId: 'v1', role: 'owner' });
  });

  it('warns before an owner changes their own role', async () => {
    setMembers([orgMember('me', 'Me Owner', 'owner'), orgMember('o2', 'Other Owner', 'owner')]);
    const ui = await render(<OrganizationMembersScreen />);

    await fireEvent.press(ui.getByLabelText('Role for Me Owner Admin'));
    expect(confirmDestructive).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Change your own role?' }),
      expect.any(Function)
    );
    expect(ui.getByLabelText('Leave organization: Me Owner')).toBeTruthy();
  });

  it('keeps an admin off owners and off the owner role', async () => {
    as('orgAdmin');
    const ui = await render(<OrganizationMembersScreen />);

    // An owner row has no chips and no remove for an admin.
    expect(ui.queryByLabelText('Role for Olga Owner Admin')).toBeNull();
    expect(ui.queryByLabelText('Remove from organization: Olga Owner')).toBeNull();
    // Admins and viewers are theirs to manage, without ever offering the owner role.
    expect(ui.getByLabelText('Role for Vic Viewer Admin')).toBeTruthy();
    expect(ui.queryByLabelText('Role for Vic Viewer Owner')).toBeNull();
    expect(ui.queryByLabelText('Role for Al Admin Owner')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Remove from organization: Vic Viewer'));
    expect(changeMutate).toHaveBeenLastCalledWith({ kind: 'remove', userId: 'v1' });
  });

  it('gives a viewer a read-only list, without emails, where they may only leave', async () => {
    as('orgViewer');
    setMembers([
      orgMember('o1', 'Olga Owner', 'owner', null),
      orgMember('me', 'Me Viewer', 'viewer', null),
    ]);
    const ui = await render(<OrganizationMembersScreen />);

    expect(ui.getByText('Olga Owner')).toBeTruthy();
    expect(ui.getByText('Only owners and admins can change roles.')).toBeTruthy();
    expect(ui.queryByLabelText(/^Role for /)).toBeNull();
    expect(ui.queryByLabelText('Remove from organization: Olga Owner')).toBeNull();
    expect(ui.getByLabelText('Leave organization: Me Viewer')).toBeTruthy();
  });

  it('maps the last-owner refusal to plain words', async () => {
    setChange({
      isError: true,
      error: { code: '55000', message: 'last owner: an organization must keep at least one owner' },
    });
    const ui = await render(<OrganizationMembersScreen />);
    expect(ui.getByText('An organization must keep at least one owner.')).toBeTruthy();
  });

  it('maps a permission refusal and never shows raw text', async () => {
    setChange({ isError: true, error: { code: '42501', message: 'only an owner may grant, change or remove an owner' } });
    const ui = await render(<OrganizationMembersScreen />);
    expect(ui.getByText("You don't have permission to do that.")).toBeTruthy();
    expect(ui.queryByText(/only an owner may/)).toBeNull();
  });

  it('shows load errors with Retry', async () => {
    const refetch = jest.fn();
    (useOrganizationMembers as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('raw'),
      refetch,
    });
    const ui = await render(<OrganizationMembersScreen />);
    expect(ui.getByText('Could not load the members.')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it.each(['commissioner', 'viewer'] as const)('blocks league-only %s', async (persona) => {
    as(persona);
    const ui = await render(<OrganizationMembersScreen />);
    expect(ui.getByText("You can't see this organization's members")).toBeTruthy();
  });

  it('follows the active organization of the mixed user', async () => {
    asMixed('og');
    let ui = await render(<OrganizationMembersScreen />);
    expect(ui.getByText('Owners')).toBeTruthy();

    asMixed('sh');
    ui = await render(<OrganizationMembersScreen />);
    expect(ui.getByText("You can't see this organization's members")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

describe('OrganizationInvitesScreen', () => {
  it.each([
    ['orgOwner', ['Owner', 'Admin', 'Viewer']],
    ['orgAdmin', ['Admin', 'Viewer']],
  ] as const)('offers a %s exactly the ladder: %j', async (persona, roles) => {
    as(persona);
    const ui = await render(<OrganizationInvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));

    for (const role of ['Owner', 'Admin', 'Viewer']) {
      expect(!!ui.queryByLabelText(`Role ${role}`)).toBe(roles.includes(role as never));
    }
  });

  it('creates an organization invite with the chosen role, uses and expiry', async () => {
    const ui = await render(<OrganizationInvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await fireEvent.press(ui.getByLabelText('Role Admin'));
    await fireEvent.changeText(ui.getByLabelText('Max uses'), '3');
    await fireEvent.press(ui.getByLabelText('Expires in 7 days'));
    await fireEvent.press(ui.getByLabelText('Create invite'));

    await waitFor(() =>
      expect(createInvite).toHaveBeenCalledWith({ role: 'admin', maxUses: 3, expiresIn: '7 days' })
    );
    expect(await ui.findByLabelText('Invite code NEWC0DE9')).toBeTruthy();
  });

  it('asks for a role, and validates max uses', async () => {
    const ui = await render(<OrganizationInvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await fireEvent.press(ui.getByLabelText('Create invite'));
    expect(ui.getByText('Choose a role.')).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Role Viewer'));
    await fireEvent.changeText(ui.getByLabelText('Max uses'), '0');
    await fireEvent.press(ui.getByLabelText('Create invite'));
    expect(ui.getByText('Max uses must be a whole number from 1 to 500.')).toBeTruthy();
    expect(createInvite).not.toHaveBeenCalled();
  });

  it('shows a create error in plain words', async () => {
    createInvite.mockRejectedValue({ code: '42501', message: 'not allowed to create a owner invite here' });
    const ui = await render(<OrganizationInvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await fireEvent.press(ui.getByLabelText('Role Owner'));
    await fireEvent.press(ui.getByLabelText('Create invite'));
    expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();
  });

  it('lists invites as organization invites, and lets an admin revoke any of them', async () => {
    as('orgAdmin');
    const ui = await render(<OrganizationInvitesScreen />);
    expect(ui.getAllByText('Organization').length).toBe(2);

    await fireEvent.press(ui.getByLabelText('Revoke THEIRS22'));
    expect(confirmDestructive).toHaveBeenCalled();
    expect(revokeMutate).toHaveBeenCalledWith('i-theirs');
  });

  it.each(['orgViewer', 'commissioner', 'leagueAdmin', 'homeManager', 'viewer'] as const)(
    'blocks %s (no organization ladder rights)',
    async (persona) => {
      as(persona);
      const ui = await render(<OrganizationInvitesScreen />);
      expect(ui.getByText("You can't manage organization invites")).toBeTruthy();
      expect(ui.queryByLabelText('New invite')).toBeNull();
    }
  );

  it('follows the active organization of the mixed user', async () => {
    asMixed('og');
    let ui = await render(<OrganizationInvitesScreen />);
    expect(ui.getByLabelText('New invite')).toBeTruthy();

    asMixed('sp');
    ui = await render(<OrganizationInvitesScreen />);
    expect(ui.getByText("You can't manage organization invites")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Billing
// ---------------------------------------------------------------------------

describe('OrganizationBillingScreen', () => {
  it('lets an owner edit the billing contact, with plan and status read-only', async () => {
    const ui = await render(<OrganizationBillingScreen />);

    expect(useOrganizationAccount).toHaveBeenCalledWith({ enabled: true });
    expect(ui.getByText('Plan: free')).toBeTruthy();
    expect(ui.getByText('Status: active')).toBeTruthy();
    expect(ui.getByText("Billing isn't connected yet")).toBeTruthy();
    expect(ui.getByLabelText('Billing contact name').props.value).toBe('Pat');

    await fireEvent.changeText(ui.getByLabelText('Billing email'), ' pat@club.org ');
    await fireEvent.changeText(ui.getByLabelText('Notes'), 'Cash');
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(accountSave).toHaveBeenCalledWith({
        billing_contact_name: 'Pat',
        billing_email: 'pat@club.org',
        notes: 'Cash',
      })
    );
    expect(await ui.findByText('Saved.')).toBeTruthy();
  });

  it('rejects a malformed email', async () => {
    const ui = await render(<OrganizationBillingScreen />);
    await fireEvent.changeText(ui.getByLabelText('Billing email'), 'pat@');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(ui.getByText('Enter a valid billing email, or leave it blank.')).toBeTruthy();
    expect(accountSave).not.toHaveBeenCalled();
  });

  it('maps a save permission error', async () => {
    accountSave.mockRejectedValue({ code: '42501', message: 'nope' });
    const ui = await render(<OrganizationBillingScreen />);
    await fireEvent.changeText(ui.getByLabelText('Notes'), 'x');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();
  });

  it('shows a load error with Retry', async () => {
    const refetch = jest.fn();
    (useOrganizationAccount as jest.Mock).mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('raw'),
      refetch,
    });
    const ui = await render(<OrganizationBillingScreen />);
    expect(ui.getByText('Could not load the billing details.')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });

  it.each(['orgAdmin', 'orgViewer', 'commissioner', 'leagueAdmin', 'viewer'] as const)(
    'blocks %s and never requests the account',
    async (persona) => {
      as(persona);
      const ui = await render(<OrganizationBillingScreen />);

      expect(ui.getByText("Only the organization's owners can manage its billing.")).toBeTruthy();
      expect(useOrganizationAccount).toHaveBeenCalledWith({ enabled: false });
      expect(ui.queryByLabelText('Billing email')).toBeNull();
    }
  );

  it('follows the active organization of the mixed user', async () => {
    asMixed('og');
    let ui = await render(<OrganizationBillingScreen />);
    expect(ui.getByLabelText('Billing email')).toBeTruthy();

    // Springfield Minors: a direct commissioner, but billing is the organization's.
    asMixed('sp');
    ui = await render(<OrganizationBillingScreen />);
    expect(ui.queryByLabelText('Billing email')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Add a league
// ---------------------------------------------------------------------------

describe('NewLeagueScreen (Add a league)', () => {
  it.each(['orgOwner', 'orgAdmin'] as const)('lets an %s add a league and opens it', async (persona) => {
    as(persona);
    const ui = await render(<NewLeagueScreen />);

    await fireEvent.changeText(ui.getByLabelText('League name'), ' Minors ');
    await fireEvent.press(ui.getByLabelText('Timezone Central'));
    await fireEvent.press(ui.getByLabelText('Add league'));

    await waitFor(() =>
      expect(createLeagueInOrganization).toHaveBeenCalledWith({
        organizationId: 'O',
        name: ' Minors ',
        timezone: 'America/Chicago',
      })
    );
    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('new-league'));
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(setActiveLeague.mock.invocationCallOrder[0]);
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith('/games'));
  });

  it('works in an organization with no league yet (Add your first league)', async () => {
    (useLeague as jest.Mock).mockReturnValue({
      ...leagueContext('orgOwner'),
      activeLeague: null,
      leaguesInActiveOrg: [],
      refresh,
      setActiveLeague,
    });
    const ui = await render(<NewLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('League name'), 'First');
    await fireEvent.press(ui.getByLabelText('Add league'));
    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('new-league'));
  });

  it('rejects a blank name and an empty Other zone', async () => {
    const ui = await render(<NewLeagueScreen />);

    await fireEvent.press(ui.getByLabelText('Add league'));
    expect(ui.getByText('Enter a league name.')).toBeTruthy();

    await fireEvent.changeText(ui.getByLabelText('League name'), 'X');
    await fireEvent.press(ui.getByLabelText('Timezone Other'));
    await fireEvent.press(ui.getByLabelText('Add league'));
    expect(ui.getByText('Enter a timezone, for example America/Chicago.')).toBeTruthy();
    expect(createLeagueInOrganization).not.toHaveBeenCalled();
  });

  it('shows a refusal in plain words and does not open anything', async () => {
    (createLeagueInOrganization as jest.Mock).mockRejectedValue({
      code: '42501',
      message: 'only organization owners and admins may add leagues',
    });
    const ui = await render(<NewLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('League name'), 'X');
    await fireEvent.press(ui.getByLabelText('Add league'));

    expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();
    expect(setActiveLeague).not.toHaveBeenCalled();
  });

  it('stops when the leagues cannot be reloaded, and a retry only reloads', async () => {
    refresh.mockRejectedValueOnce(new Error('offline'));
    const ui = await render(<NewLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('League name'), 'X');
    await fireEvent.press(ui.getByLabelText('Add league'));

    expect(await ui.findByText(/your leagues could not be reloaded/)).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Try again'));
    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('new-league'));
    expect(createLeagueInOrganization).toHaveBeenCalledTimes(1);
  });

  it.each(['orgViewer', 'commissioner', 'leagueAdmin'] as const)('blocks %s', async (persona) => {
    as(persona);
    const ui = await render(<NewLeagueScreen />);
    expect(ui.getByText("You can't add a league")).toBeTruthy();
    expect(ui.queryByLabelText('League name')).toBeNull();
  });

  it('follows the active organization of the mixed user', async () => {
    asMixed('og');
    let ui = await render(<NewLeagueScreen />);
    expect(ui.getByLabelText('League name')).toBeTruthy();

    asMixed('sp');
    ui = await render(<NewLeagueScreen />);
    expect(ui.getByText("You can't add a league")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Create an organization
// ---------------------------------------------------------------------------

describe('CreateOrganizationScreen', () => {
  it('creates the organization, makes it active and goes to the Organization screen', async () => {
    as('commissioner');
    const ui = await render(<CreateOrganizationScreen />);

    await fireEvent.changeText(ui.getByLabelText('Organization name'), ' Second Org ');
    await fireEvent.press(ui.getByLabelText('Create organization'));

    await waitFor(() => expect(createOrganization).toHaveBeenCalledWith(' Second Org '));
    await waitFor(() => expect(setActiveOrganization).toHaveBeenCalledWith('new-org'));
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(
      setActiveOrganization.mock.invocationCallOrder[0]
    );
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith('/settings/organization'));
  });

  it('rejects a blank name', async () => {
    const ui = await render(<CreateOrganizationScreen />);
    await fireEvent.press(ui.getByLabelText('Create organization'));
    expect(ui.getByText('Enter an organization name.')).toBeTruthy();
    expect(createOrganization).not.toHaveBeenCalled();
  });

  it('shows the server error in plain words', async () => {
    (createOrganization as jest.Mock).mockRejectedValue({
      code: '22023',
      message: 'organization name must be 1 to 100 characters',
    });
    const ui = await render(<CreateOrganizationScreen />);
    await fireEvent.changeText(ui.getByLabelText('Organization name'), 'X');
    await fireEvent.press(ui.getByLabelText('Create organization'));
    expect(await ui.findByText('Organization names must be 1 to 100 characters.')).toBeTruthy();
    expect(setActiveOrganization).not.toHaveBeenCalled();
  });

  it('stops when the leagues cannot be reloaded, and a retry never creates a second organization', async () => {
    refresh.mockRejectedValueOnce(new Error('offline'));
    const ui = await render(<CreateOrganizationScreen />);
    await fireEvent.changeText(ui.getByLabelText('Organization name'), 'X');
    await fireEvent.press(ui.getByLabelText('Create organization'));

    expect(await ui.findByText(/your leagues could not be reloaded/)).toBeTruthy();
    expect(setActiveOrganization).not.toHaveBeenCalled();

    await fireEvent.press(ui.getByLabelText('Try again'));
    await waitFor(() => expect(setActiveOrganization).toHaveBeenCalledWith('new-org'));
    expect(createOrganization).toHaveBeenCalledTimes(1);
  });
});
