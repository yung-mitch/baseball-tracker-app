import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { ScrollView, Share } from 'react-native';

import AccountScreen from '@/app/(tabs)/settings/account';
import SettingsScreen from '@/app/(tabs)/settings/index';
import InvitesScreen from '@/app/(tabs)/settings/invites';
import MembersScreen from '@/app/(tabs)/settings/members';
import { useSession } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import type { InviteRow } from '@/lib/invites';
import {
  useChangeMember,
  useCreateInvite,
  useInvites,
  useLeagueAccount,
  useLeagueMembers,
  useMyProfile,
  useRevokeInvite,
  useUpdateLeagueAccount,
  useUpdateMyProfile,
} from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import type { LeagueMember, LeagueMembership } from '@/lib/memberships';
import { useTeams } from '@/lib/roster-api';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack = true;
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
    replace: mockReplace,
    canGoBack: () => mockCanGoBack,
  }),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn() }));
jest.mock('@/lib/confirm', () => ({
  confirmDestructive: jest.fn((_options: unknown, onConfirm: () => void) => onConfirm()),
}));
jest.mock('@/lib/league-api', () => ({
  useMyProfile: jest.fn(),
  useUpdateMyProfile: jest.fn(),
  useLeagueMembers: jest.fn(),
  useChangeMember: jest.fn(),
  useInvites: jest.fn(),
  useCreateInvite: jest.fn(),
  useRevokeInvite: jest.fn(),
  useLeagueAccount: jest.fn(),
  useUpdateLeagueAccount: jest.fn(),
}));

// ---------------------------------------------------------------------------
// Personas: the caller ("me") in league L.
// ---------------------------------------------------------------------------

const league = (
  role: LeagueMembership['role'],
  teams: LeagueMembership['teams'] = []
): LeagueMembership => ({ id: 'L', name: 'Sunday League', role, teams });

const PERSONAS = {
  commissioner: { league: league('commissioner'), superAdmin: false },
  leagueAdmin: { league: league('league_admin'), superAdmin: false },
  manager: { league: league(null, [{ id: 't1', name: 'Tigers', role: 'manager' }]), superAdmin: false },
  teamAdmin: { league: league(null, [{ id: 't1', name: 'Tigers', role: 'team_admin' }]), superAdmin: false },
  viewer: { league: league('viewer'), superAdmin: false },
  superAdmin: { league: league(null), superAdmin: true },
} as const;
type Persona = keyof typeof PERSONAS;

const setActiveLeague = jest.fn();
const signOut = jest.fn();

function as(persona: Persona, others: LeagueMembership[] = []) {
  const { league: active, superAdmin } = PERSONAS[persona];
  (useLeague as jest.Mock).mockReturnValue({
    memberships: [active, ...others],
    activeLeague: active,
    isSuperAdmin: superAdmin,
    setActiveLeague,
    refresh: jest.fn(),
    loading: false,
    error: null,
  });
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

const member = (
  id: string,
  name: string,
  league_role: LeagueMember['league_role'],
  team_roles: LeagueMember['team_roles'] = [],
  email: string | null = null
): LeagueMember => ({ user_id: id, display_name: name, email, league_role, team_roles });

const MEMBERS: LeagueMember[] = [
  member('c1', 'Cara Comm', 'commissioner', [], 'cara@x.io'),
  member('a1', 'Al Admin', 'league_admin', [], 'al@x.io'),
  member('m1', 'Mo Manager', null, [{ team_id: 't1', team_name: 'Tigers', role: 'manager' }]),
  member('ta', 'Tia Teamadmin', null, [{ team_id: 't1', team_name: 'Tigers', role: 'team_admin' }]),
  member('bm', 'Ben Bears', null, [{ team_id: 't2', team_name: 'Bears', role: 'manager' }]),
  member('v1', 'Vic Viewer', 'viewer'),
];

const future = '2099-01-01T00:00:00Z';
const past = '2000-01-01T00:00:00Z';
const invite = (overrides: Partial<InviteRow>): InviteRow => ({
  id: 'i',
  league_id: 'L',
  code: 'CODE0000',
  role: 'viewer',
  team_id: null,
  team_name: null,
  created_by: 'c1',
  created_by_name: 'Cara Comm',
  expires_at: future,
  max_uses: 5,
  use_count: 0,
  revoked_at: null,
  created_at: '2026-10-20T00:00:00Z',
  ...overrides,
});
const INVITES: InviteRow[] = [
  invite({ id: 'i-active', code: 'ACTIVE22' }),
  invite({ id: 'i-team', code: 'TIGERS22', team_id: 't1', team_name: 'Tigers', role: 'team_admin' }),
  invite({ id: 'i-expired', code: 'EXPIRED2', expires_at: past }),
  invite({ id: 'i-used', code: 'USEDUP22', use_count: 5 }),
  invite({ id: 'i-revoked', code: 'REVOKED2', revoked_at: past }),
];

const profileSave = jest.fn();
const changeMutate = jest.fn();
const createInvite = jest.fn();
const revokeMutate = jest.fn();
const accountSave = jest.fn();

function setChange(overrides: object = {}) {
  (useChangeMember as jest.Mock).mockReturnValue({
    mutate: changeMutate,
    isPending: false,
    isError: false,
    error: null,
    ...overrides,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true;
  as('commissioner');
  (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'me' } }, signOut });
  signOut.mockResolvedValue(undefined);
  setActiveLeague.mockResolvedValue(undefined);
  profileSave.mockResolvedValue(undefined);
  createInvite.mockResolvedValue({ id: 'new', code: 'NEWC0DE9' });
  accountSave.mockResolvedValue(undefined);
  (useMyProfile as jest.Mock).mockReturnValue({
    data: { displayName: 'Ann' },
    isError: false,
    refetch: jest.fn(),
  });
  (useUpdateMyProfile as jest.Mock).mockReturnValue({ mutateAsync: profileSave, isPending: false });
  (useLeagueMembers as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: MEMBERS,
    refetch: jest.fn(),
  });
  setChange();
  (useInvites as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: INVITES,
    refetch: jest.fn(),
  });
  (useTeams as jest.Mock).mockReturnValue({
    data: [
      { id: 't2', name: 'Bears', shortName: null },
      { id: 't1', name: 'Tigers', shortName: null },
    ],
    isError: false,
  });
  (useCreateInvite as jest.Mock).mockReturnValue({ mutateAsync: createInvite, isPending: false });
  (useRevokeInvite as jest.Mock).mockReturnValue({
    mutate: revokeMutate,
    isPending: false,
    isError: false,
    error: null,
  });
  (useLeagueAccount as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: {
      plan: 'free',
      status: 'active',
      billing_contact_name: 'Pat',
      billing_email: null,
      notes: null,
    },
    refetch: jest.fn(),
  });
  (useUpdateLeagueAccount as jest.Mock).mockReturnValue({ mutateAsync: accountSave, isPending: false });
});

// ---------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------

describe('SettingsScreen', () => {
  it.each([
    ['commissioner', true, true, true],
    ['superAdmin', true, true, true],
    ['leagueAdmin', true, true, false],
    ['manager', true, true, false],
    ['teamAdmin', false, false, false],
    ['viewer', false, false, false],
  ] as const)('as %s shows members=%s invites=%s account=%s', async (persona, members, invites, account) => {
    as(persona);
    const ui = await render(<SettingsScreen />);

    expect(!!ui.queryByLabelText('Members')).toBe(members);
    expect(!!ui.queryByLabelText('Invites')).toBe(invites);
    expect(!!ui.queryByLabelText('League account')).toBe(account);
    // Every member gets League settings, Seasons and Rules (read-only below staff).
    expect(ui.getByLabelText('League settings')).toBeTruthy();
    expect(ui.getByLabelText('Seasons')).toBeTruthy();
    expect(ui.getByLabelText('Rules')).toBeTruthy();
    // Everyone keeps join/create and sign out.
    expect(ui.getByLabelText('Join another league')).toBeTruthy();
    expect(ui.getByLabelText('Create a league')).toBeTruthy();
    expect(ui.getByLabelText('Sign out')).toBeTruthy();
  });

  it('opens the league screens and join/create', async () => {
    const ui = await render(<SettingsScreen />);

    await fireEvent.press(ui.getByLabelText('League settings'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/league');
    await fireEvent.press(ui.getByLabelText('Seasons'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/seasons');
    await fireEvent.press(ui.getByLabelText('Rules'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/rules');
    await fireEvent.press(ui.getByLabelText('Members'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/members');
    await fireEvent.press(ui.getByLabelText('Invites'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/invites');
    await fireEvent.press(ui.getByLabelText('League account'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/account');
    await fireEvent.press(ui.getByLabelText('Join another league'));
    expect(mockPush).toHaveBeenLastCalledWith('/league/join');
    await fireEvent.press(ui.getByLabelText('Create a league'));
    expect(mockPush).toHaveBeenLastCalledWith('/league/create');
  });

  it('shows the active league and switches with setActiveLeague', async () => {
    as('commissioner', [
      { id: 'L2', name: 'Weekday League', role: null, teams: [{ id: 'x', name: 'Owls', role: 'manager' }] },
    ]);
    const ui = await render(<SettingsScreen />);

    expect(ui.getAllByText('Sunday League').length).toBeGreaterThan(0);
    expect(ui.getByLabelText('Sunday League, Commissioner').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(ui.getByLabelText('Weekday League, Manager, Owls'));
    expect(setActiveLeague).toHaveBeenCalledWith('L2');
  });

  it('hides the switcher with one league', async () => {
    as('viewer');
    const ui = await render(<SettingsScreen />);
    expect(ui.queryByText('Switch league')).toBeNull();
    expect(ui.getByText('Viewer')).toBeTruthy();
  });

  it('saves the display name, validating it first', async () => {
    const ui = await render(<SettingsScreen />);
    expect(ui.getByLabelText('Display name').props.value).toBe('Ann');

    await fireEvent.changeText(ui.getByLabelText('Display name'), '   ');
    await fireEvent.press(ui.getByLabelText('Save name'));
    expect(ui.getByText('Enter a display name.')).toBeTruthy();
    expect(profileSave).not.toHaveBeenCalled();

    await fireEvent.changeText(ui.getByLabelText('Display name'), 'Ann B');
    await fireEvent.press(ui.getByLabelText('Save name'));
    await waitFor(() => expect(profileSave).toHaveBeenCalledWith('Ann B'));
    expect(await ui.findByText('Name saved.')).toBeTruthy();
  });

  it('caps the display name at the shared 60-character rule', async () => {
    const ui = await render(<SettingsScreen />);
    expect(ui.getByLabelText('Display name').props.maxLength).toBe(60);
  });

  it('shows a profile load failure with Retry', async () => {
    const refetch = jest.fn();
    (useMyProfile as jest.Mock).mockReturnValue({ data: undefined, isError: true, refetch });
    const ui = await render(<SettingsScreen />);

    expect(ui.getByText('Could not load your profile.')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Try again'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('signs out, and shows a sign-out error', async () => {
    signOut.mockRejectedValueOnce(new Error('offline'));
    const ui = await render(<SettingsScreen />);

    await fireEvent.press(ui.getByLabelText('Sign out'));
    expect(await ui.findByText('offline')).toBeTruthy();
    expect(signOut).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

describe('MembersScreen', () => {
  it('groups members and lets a commissioner change and remove anyone', async () => {
    const ui = await render(<MembersScreen />);

    expect(ui.getByText('League staff')).toBeTruthy();
    expect(ui.getByText('Teams')).toBeTruthy();
    expect(ui.getByText('Viewers')).toBeTruthy();
    expect(ui.getByText('cara@x.io')).toBeTruthy();
    expect(ui.getByText('Bears')).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Role for Al Admin Viewer'));
    expect(changeMutate).toHaveBeenCalledWith({ kind: 'league-role', userId: 'a1', role: 'viewer' });

    await fireEvent.press(ui.getByLabelText('Role for Cara Comm League admin'));
    expect(changeMutate).toHaveBeenLastCalledWith({
      kind: 'league-role',
      userId: 'c1',
      role: 'league_admin',
    });

    await fireEvent.press(ui.getByLabelText('Remove from league: Vic Viewer'));
    expect(confirmDestructive).toHaveBeenCalled();
    expect(changeMutate).toHaveBeenLastCalledWith({ kind: 'remove-league', userId: 'v1' });

    await fireEvent.press(ui.getByLabelText('Role for Ben Bears on Bears Team admin'));
    expect(changeMutate).toHaveBeenLastCalledWith({
      kind: 'team-role',
      teamId: 't2',
      userId: 'bm',
      role: 'team_admin',
    });
  });

  it('asks before granting the commissioner role, and grants only on confirm', async () => {
    const confirm = confirmDestructive as jest.Mock;
    confirm.mockImplementationOnce(() => {}); // Cancel.
    const ui = await render(<MembersScreen />);

    await fireEvent.press(ui.getByLabelText('Role for Vic Viewer Commissioner'));
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Make Vic Viewer a commissioner?',
        confirmLabel: 'Make commissioner',
      }),
      expect.any(Function)
    );
    expect(changeMutate).not.toHaveBeenCalled();

    // Confirmed (the default mock runs onConfirm).
    await fireEvent.press(ui.getByLabelText('Role for Vic Viewer Commissioner'));
    expect(changeMutate).toHaveBeenCalledWith({
      kind: 'league-role',
      userId: 'v1',
      role: 'commissioner',
    });
  });

  it('does not ask before a lower league role', async () => {
    const ui = await render(<MembersScreen />);

    await fireEvent.press(ui.getByLabelText('Role for Vic Viewer League admin'));
    expect(confirmDestructive).not.toHaveBeenCalled();
    expect(changeMutate).toHaveBeenCalledWith({
      kind: 'league-role',
      userId: 'v1',
      role: 'league_admin',
    });
  });

  it("keeps a league admin off commissioner rows and the commissioner role", async () => {
    as('leagueAdmin');
    const ui = await render(<MembersScreen />);

    expect(ui.getByText('Cara Comm')).toBeTruthy();
    expect(ui.queryByLabelText('Role for Cara Comm League admin')).toBeNull();
    expect(ui.queryByLabelText('Remove from league: Cara Comm')).toBeNull();
    expect(ui.getByLabelText('Role for Vic Viewer League admin')).toBeTruthy();
    expect(ui.queryByLabelText('Role for Vic Viewer Commissioner')).toBeNull();
  });

  it("shows a manager only their own team, without the manager role", async () => {
    as('manager');
    const ui = await render(<MembersScreen />);

    expect(ui.queryByText('League staff')).toBeNull();
    expect(ui.queryByText('Viewers')).toBeNull();
    expect(ui.queryByText('Bears')).toBeNull();
    expect(ui.getByText('Tigers')).toBeTruthy();
    // Another manager's row is read-only.
    expect(ui.queryByLabelText('Remove from Tigers: Mo Manager')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Role for Tia Teamadmin on Tigers Viewer'));
    expect(changeMutate).toHaveBeenCalledWith({
      kind: 'team-role',
      teamId: 't1',
      userId: 'ta',
      role: 'viewer',
    });
    expect(ui.queryByLabelText('Role for Tia Teamadmin on Tigers Manager')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Remove from Tigers: Tia Teamadmin'));
    expect(changeMutate).toHaveBeenLastCalledWith({ kind: 'remove-team', teamId: 't1', userId: 'ta' });
  });

  it('lists role chips in a stable order, whatever the current role is', async () => {
    const ui = await render(<MembersScreen />);
    const chips = (prefix: string) =>
      ui.getAllByLabelText(new RegExp(`^${prefix} `)).map((chip) => chip.props.accessibilityLabel);

    // Tia's current role (team admin) must not jump to the front.
    expect(chips('Role for Tia Teamadmin on Tigers')).toEqual([
      'Role for Tia Teamadmin on Tigers Manager',
      'Role for Tia Teamadmin on Tigers Team admin',
      'Role for Tia Teamadmin on Tigers Viewer',
    ]);
    expect(chips('Role for Al Admin')).toEqual([
      'Role for Al Admin Commissioner',
      'Role for Al Admin League admin',
      'Role for Al Admin Viewer',
    ]);
  });

  it.each(['viewer', 'teamAdmin'] as const)('blocks a %s', async (persona) => {
    as(persona);
    const ui = await render(<MembersScreen />);
    expect(ui.getByText('Only league staff and team managers can manage members.')).toBeTruthy();
  });

  it('offers a way back from a blocked screen, to Settings when there is no history', async () => {
    as('viewer');
    mockCanGoBack = false;
    const ui = await render(<MembersScreen />);

    await fireEvent.press(ui.getByLabelText('Back to settings'));
    expect(mockReplace).toHaveBeenCalledWith('/settings');
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('scrolls a failed change back to the top, where the error is shown', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
    const ui = await render(<MembersScreen />);
    expect(scrollTo).not.toHaveBeenCalled();

    setChange({ isError: true, error: { code: '42501', message: 'no' } });
    await ui.rerender(<MembersScreen />);

    expect(ui.getByText("You don't have permission to do that.")).toBeTruthy();
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
    scrollTo.mockRestore();
  });

  it('maps the last-commissioner error', async () => {
    setChange({ isError: true, error: { code: '55000', message: 'a league must keep…' } });
    const ui = await render(<MembersScreen />);
    expect(ui.getByText('A league needs at least one commissioner')).toBeTruthy();
  });

  it('maps a permission error', async () => {
    setChange({ isError: true, error: { code: '42501', message: 'nope' } });
    const ui = await render(<MembersScreen />);
    expect(ui.getByText("You don't have permission to do that.")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

describe('InvitesScreen', () => {
  it('lists statuses and offers Revoke only on active invites', async () => {
    const ui = await render(<InvitesScreen />);

    for (const status of ['expired', 'used up', 'revoked']) expect(ui.getByText(status)).toBeTruthy();
    expect(ui.getAllByText('active')).toHaveLength(2);
    expect(ui.getByLabelText('Revoke ACTIVE22')).toBeTruthy();
    expect(ui.queryByLabelText('Revoke EXPIRED2')).toBeNull();
    expect(ui.queryByLabelText('Revoke REVOKED2')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Revoke ACTIVE22'));
    expect(confirmDestructive).toHaveBeenCalled();
    expect(revokeMutate).toHaveBeenCalledWith('i-active');
  });

  it('creates an invite as a commissioner, then copies and shares the code', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    const ui = await render(<InvitesScreen />);

    await fireEvent.press(ui.getByLabelText('New invite'));
    expect(ui.getByLabelText('League')).toBeTruthy();
    expect(ui.getByLabelText('Bears')).toBeTruthy();
    expect(ui.getByLabelText('Role Commissioner')).toBeTruthy();

    // A role must be chosen.
    await fireEvent.press(ui.getByLabelText('Create invite'));
    expect(ui.getByText('Choose a role.')).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Tigers'));
    await fireEvent.press(ui.getByLabelText('Role Manager'));
    await fireEvent.changeText(ui.getByLabelText('Max uses'), '3');
    await fireEvent.press(ui.getByLabelText('Expires in 30 days'));
    await fireEvent.press(ui.getByLabelText('Create invite'));

    await waitFor(() =>
      expect(createInvite).toHaveBeenCalledWith({
        teamId: 't1',
        role: 'manager',
        maxUses: 3,
        expiresIn: '30 days',
      })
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

  it('tells two teams with the same name apart', async () => {
    (useTeams as jest.Mock).mockReturnValue({
      data: [
        { id: 'ta', name: 'Tigers', shortName: null },
        { id: 'tb', name: 'Tigers', shortName: null },
      ],
      isError: false,
    });
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));

    // The chips are named by their text, inside a radiogroup named "Scope".
    const group = ui.getByLabelText('Scope');
    expect(group.props.accessibilityRole).toBe('radiogroup');
    const scopes = within(group).getAllByLabelText('Tigers');
    expect(scopes).toHaveLength(2);
    await fireEvent.press(scopes[1]);
    await fireEvent.press(ui.getByLabelText('Role Viewer'));
    await fireEvent.press(ui.getByLabelText('Create invite'));

    await waitFor(() => expect(createInvite).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'tb' })));
  });

  it('says the code could not be copied, and keeps it selectable', async () => {
    (Clipboard.setStringAsync as jest.Mock).mockRejectedValueOnce(new Error('denied'));
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await fireEvent.press(ui.getByLabelText('Role Viewer'));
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
    await fireEvent.press(ui.getByLabelText('Role Viewer'));
    await fireEvent.changeText(ui.getByLabelText('Max uses'), '0');
    await fireEvent.press(ui.getByLabelText('Create invite'));

    expect(ui.getByText('Max uses must be a whole number from 1 to 500.')).toBeTruthy();
    expect(createInvite).not.toHaveBeenCalled();
  });

  it('shows a create error in friendly text', async () => {
    createInvite.mockRejectedValue({ code: '42501', message: 'not allowed' });
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await fireEvent.press(ui.getByLabelText('Role Viewer'));
    await fireEvent.press(ui.getByLabelText('Create invite'));

    expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();
  });

  it('keeps the commissioner role from a league admin', async () => {
    as('leagueAdmin');
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));

    expect(ui.getByLabelText('Role League admin')).toBeTruthy();
    expect(ui.queryByLabelText('Role Commissioner')).toBeNull();
  });

  it('gives a manager only their team and team_admin/viewer', async () => {
    as('manager');
    const ui = await render(<InvitesScreen />);
    // A manager may revoke their team's invite, not a league invite.
    expect(ui.getByLabelText('Revoke TIGERS22')).toBeTruthy();
    expect(ui.queryByLabelText('Revoke ACTIVE22')).toBeNull();

    await fireEvent.press(ui.getByLabelText('New invite'));
    expect(ui.queryByLabelText('League')).toBeNull();
    expect(ui.queryByLabelText('Bears')).toBeNull();
    expect(ui.getByLabelText('Tigers')).toBeTruthy();
    expect(ui.getByLabelText('Role Team admin')).toBeTruthy();
    expect(ui.getByLabelText('Role Viewer')).toBeTruthy();
    expect(ui.queryByLabelText('Role Manager')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Role Team admin'));
    await fireEvent.press(ui.getByLabelText('Create invite'));
    await waitFor(() =>
      expect(createInvite).toHaveBeenCalledWith({
        teamId: 't1',
        role: 'team_admin',
        maxUses: 1,
        expiresIn: '14 days',
      })
    );
  });

  it("offers a manager their own teams while the league's teams load", async () => {
    as('manager');
    (useTeams as jest.Mock).mockReturnValue({ data: undefined, isError: false });
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));

    expect(ui.getByLabelText('Tigers')).toBeTruthy();
  });

  it.each(['viewer', 'teamAdmin'] as const)('blocks a %s', async (persona) => {
    as(persona);
    const ui = await render(<InvitesScreen />);
    expect(ui.getByText('Only league staff and team managers can manage invites.')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

describe('AccountScreen', () => {
  it.each(['commissioner', 'superAdmin'] as const)(
    'lets a %s edit billing contact fields, with plan and status read-only',
    async (persona) => {
      as(persona);
      const ui = await render(<AccountScreen />);

      expect(useLeagueAccount).toHaveBeenCalledWith({ enabled: true });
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
    }
  );

  it('rejects a malformed email', async () => {
    const ui = await render(<AccountScreen />);
    await fireEvent.changeText(ui.getByLabelText('Billing email'), 'pat@');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(ui.getByText('Enter a valid billing email, or leave it blank.')).toBeTruthy();
    expect(accountSave).not.toHaveBeenCalled();
  });

  it('maps a save permission error', async () => {
    accountSave.mockRejectedValue({ code: '42501', message: 'nope' });
    const ui = await render(<AccountScreen />);
    await fireEvent.changeText(ui.getByLabelText('Notes'), 'x');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();
  });

  it.each(['leagueAdmin', 'manager', 'viewer'] as const)('blocks a %s', async (persona) => {
    as(persona);
    const ui = await render(<AccountScreen />);

    expect(ui.getByText('Only the commissioner can manage the league account.')).toBeTruthy();
    expect(useLeagueAccount).toHaveBeenCalledWith({ enabled: false });
  });
});
