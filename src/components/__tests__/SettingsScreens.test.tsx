import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { ScrollView } from 'react-native';

import SettingsScreen from '@/app/(tabs)/settings/index';
import MembersScreen from '@/app/(tabs)/settings/members';
import { useSession } from '@/lib/auth';
import { confirmDestructive } from '@/lib/confirm';
import {
  useChangeMember,
  useLeagueMembers,
  useMyProfile,
  useSetMyTeam,
  useUpdateMyProfile,
} from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import type { LeagueMember } from '@/lib/memberships';
import { useTeams } from '@/lib/roster-api';
import { leagueContext, type PersonaName } from '@/test/personas';
import { choose, openSelect } from '@/test/select-field';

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
const mockSetAppearance = jest.fn();
jest.mock('@/hooks/use-theme', () => ({
  ...jest.requireActual('@/hooks/use-theme'),
  useAppearance: () => ({ choice: 'system', setChoice: mockSetAppearance }),
}));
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
  useSetMyTeam: jest.fn(),
  useLeagueMembers: jest.fn(),
  useChangeMember: jest.fn(),
}));

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

const member = (
  id: string,
  name: string,
  role: LeagueMember['role'],
  extra: Partial<LeagueMember> = {}
): LeagueMember => ({
  user_id: id,
  display_name: name,
  email: null,
  role,
  my_team_id: null,
  is_original_owner: false,
  ...extra,
});

const MEMBERS: LeagueMember[] = [
  member('c1', 'Cara Creator', 'owner', { email: 'cara@x.io', is_original_owner: true }),
  member('o2', 'Olga Owner', 'owner'),
  member('s1', 'Sam Scorer', 'scorer'),
  member('v1', 'Vic Viewer', 'viewer'),
  member('me', 'Me Myself', 'viewer'),
];

const profileSave = jest.fn();
const changeMutate = jest.fn();
const setMyTeam = jest.fn();
const signOut = jest.fn();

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
  as('owner');
  (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'me' } }, signOut });
  signOut.mockResolvedValue(undefined);
  profileSave.mockResolvedValue(undefined);
  (useMyProfile as jest.Mock).mockReturnValue({
    data: { displayName: 'Ann' },
    isError: false,
    refetch: jest.fn(),
  });
  (useUpdateMyProfile as jest.Mock).mockReturnValue({ mutateAsync: profileSave, isPending: false });
  (useSetMyTeam as jest.Mock).mockReturnValue({
    mutate: setMyTeam,
    isPending: false,
    isError: false,
    error: null,
  });
  (useLeagueMembers as jest.Mock).mockReturnValue({
    isPending: false,
    isError: false,
    data: MEMBERS,
    refetch: jest.fn(),
  });
  setChange();
  (useTeams as jest.Mock).mockReturnValue({
    data: [
      { id: 'home', name: 'Rockets', shortName: null },
      { id: 'away', name: 'Comets', shortName: null },
    ],
    isError: false,
  });
});

// ---------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------

describe('SettingsScreen', () => {
  it.each(['originalOwner', 'owner', 'superAdmin', 'scorer', 'viewer'] as const)(
    'as %s shows the league screens, Members, Invites and sign out, and no organization controls',
    async (persona) => {
      as(persona);
      const ui = await render(<SettingsScreen />);

      expect(ui.getByLabelText('League settings')).toBeTruthy();
      expect(ui.getByLabelText('Seasons')).toBeTruthy();
      expect(ui.getByLabelText('Rules')).toBeTruthy();
      expect(ui.getByLabelText('Members')).toBeTruthy();
      expect(ui.getByLabelText('Invites')).toBeTruthy();
      expect(ui.getByLabelText('Join another league')).toBeTruthy();
      expect(ui.getByLabelText('Sign out')).toBeTruthy();
      expect(ui.queryByLabelText('Create an organization')).toBeNull();
      expect(ui.queryByText('Organization')).toBeNull();
    }
  );

  it('opens the league screens and join', async () => {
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
    await fireEvent.press(ui.getByLabelText('Join another league'));
    expect(mockPush).toHaveBeenLastCalledWith('/league/join');
    await fireEvent.press(ui.getByLabelText('Create a league'));
    expect(mockPush).toHaveBeenLastCalledWith('/league/create');
  });

  it('shows the active league with the caller role', async () => {
    as('originalOwner');
    const ui = await render(<SettingsScreen />);
    expect(ui.getByText('Sunday League')).toBeTruthy();
    expect(ui.getByText('Original owner')).toBeTruthy();
  });

  describe('My team', () => {
    it.each(['originalOwner', 'owner', 'scorer', 'viewer', 'superAdmin'] as const)(
      'lists the league teams and None for a %s, and saves the pick',
      async (persona) => {
        as(persona);
        const ui = await render(<SettingsScreen />);

        await openSelect(ui, 'My team');
        expect(ui.getByLabelText('None')).toBeTruthy();
        expect(ui.getByLabelText('Rockets')).toBeTruthy();
        expect(ui.getByLabelText('Comets')).toBeTruthy();

        await fireEvent.press(ui.getByLabelText('Comets'));
        expect(setMyTeam).toHaveBeenLastCalledWith('away');
        await choose(ui, 'My team', 'None');
        expect(setMyTeam).toHaveBeenLastCalledWith(null);
      }
    );

    it('shows the current default team as selected', async () => {
      as('scorer'); // default team "home"
      const ui = await render(<SettingsScreen />);
      await openSelect(ui, 'My team');
      expect(ui.getByLabelText('Rockets').props.accessibilityState).toMatchObject({ selected: true });
      expect(ui.getByLabelText('None').props.accessibilityState).toMatchObject({ selected: false });
    });

    it('shows None when the default team was deleted', async () => {
      as('scorer');
      (useTeams as jest.Mock).mockReturnValue({
        data: [{ id: 'away', name: 'Comets', shortName: null }],
        isError: false,
      });
      const ui = await render(<SettingsScreen />);
      await openSelect(ui, 'My team');
      expect(ui.getByLabelText('None').props.accessibilityState).toMatchObject({ selected: true });
    });

    it('shows a refusal in plain words', async () => {
      (useSetMyTeam as jest.Mock).mockReturnValue({
        mutate: setMyTeam,
        isPending: false,
        isError: true,
        error: { code: '42501', message: 'no' },
      });
      const ui = await render(<SettingsScreen />);
      expect(ui.getByText("You don't have permission to do that.")).toBeTruthy();
    });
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
  it('groups members by role and lets an owner change and remove them', async () => {
    const ui = await render(<MembersScreen />);

    expect(ui.getByText('Owners')).toBeTruthy();
    expect(ui.getByText('Scorers')).toBeTruthy();
    expect(ui.getByText('Viewers')).toBeTruthy();
    expect(ui.getByText('cara@x.io')).toBeTruthy();

    await choose(ui, 'Role for Sam Scorer', 'Role for Sam Scorer Viewer');
    expect(changeMutate).toHaveBeenCalledWith({ kind: 'league-role', userId: 's1', role: 'viewer' });

    // An owner can be demoted too (but never the original owner).
    await choose(ui, 'Role for Olga Owner', 'Role for Olga Owner Scorer');
    expect(changeMutate).toHaveBeenLastCalledWith({ kind: 'league-role', userId: 'o2', role: 'scorer' });

    await fireEvent.press(ui.getByLabelText('Remove from league: Vic Viewer'));
    expect(confirmDestructive).toHaveBeenCalled();
    expect(changeMutate).toHaveBeenLastCalledWith({ kind: 'remove-league', userId: 'v1' });
  });

  it('offers Invite people to whoever can invite, and opens Invites', async () => {
    const ui = await render(<MembersScreen />);
    await fireEvent.press(ui.getByLabelText('Invite people'));
    expect(mockPush).toHaveBeenLastCalledWith('/settings/invites');
  });

  it('offers Invite people to a viewer too: they invite viewers', async () => {
    as('viewer');
    const ui = await render(<MembersScreen />);
    expect(ui.getByLabelText('Invite people')).toBeTruthy();
  });

  it('shows the original owner as such, with no role chips and no Remove', async () => {
    const ui = await render(<MembersScreen />);

    expect(ui.getByText('Cara Creator')).toBeTruthy();
    expect(ui.getByText('Original owner')).toBeTruthy();
    expect(ui.queryByLabelText(/^Role for Cara Creator/)).toBeNull();
    expect(ui.queryByLabelText(/^Remove from league: Cara Creator/)).toBeNull();
    expect(ui.queryByLabelText(/^Leave league: Cara Creator/)).toBeNull();
  });

  it('gives the original owner no controls on their own row either', async () => {
    (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'c1' } }, signOut });
    as('originalOwner');
    const ui = await render(<MembersScreen />);

    expect(ui.queryByLabelText(/^Leave league/)).toBeNull();
    expect(ui.queryByLabelText(/^Role for Cara Creator/)).toBeNull();
    // They still manage everyone else.
    expect(ui.getByLabelText(/^Role for Olga Owner: /)).toBeTruthy();
  });

  it('asks before granting the owner role, and grants only on confirm', async () => {
    const confirm = confirmDestructive as jest.Mock;
    confirm.mockImplementationOnce(() => {}); // Cancel.
    const ui = await render(<MembersScreen />);

    await choose(ui, 'Role for Vic Viewer', 'Role for Vic Viewer Owner');
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Make Vic Viewer an owner?', confirmLabel: 'Make owner' }),
      expect.any(Function)
    );
    expect(changeMutate).not.toHaveBeenCalled();

    // Confirmed (the default mock runs onConfirm).
    await choose(ui, 'Role for Vic Viewer', 'Role for Vic Viewer Owner');
    expect(changeMutate).toHaveBeenCalledWith({ kind: 'league-role', userId: 'v1', role: 'owner' });
  });

  it('does not ask before a lower role', async () => {
    const ui = await render(<MembersScreen />);

    await choose(ui, 'Role for Vic Viewer', 'Role for Vic Viewer Scorer');
    expect(confirmDestructive).not.toHaveBeenCalled();
    expect(changeMutate).toHaveBeenCalledWith({ kind: 'league-role', userId: 'v1', role: 'scorer' });
  });

  it('lists role chips in a stable order, whatever the current role is', async () => {
    const ui = await render(<MembersScreen />);
    const chips = (prefix: string) =>
      ui.getAllByLabelText(new RegExp(`^${prefix} `)).map((chip) => chip.props.accessibilityLabel);

    await openSelect(ui, 'Role for Sam Scorer');
    expect(chips('Role for Sam Scorer')).toEqual([
      'Role for Sam Scorer Owner',
      'Role for Sam Scorer Scorer',
      'Role for Sam Scorer Viewer',
    ]);
  });

  it.each(['scorer', 'viewer'] as const)(
    'shows a %s the members read-only, with Leave on their own row',
    async (persona) => {
      as(persona);
      const ui = await render(<MembersScreen />);

      expect(ui.getByText('Sam Scorer')).toBeTruthy();
      expect(ui.queryByLabelText(/^Role for /)).toBeNull();
      expect(ui.queryByLabelText('Remove from league: Vic Viewer')).toBeNull();
      // Anyone can leave; here "me" is a row of the directory.
      await fireEvent.press(ui.getByLabelText('Leave league: Me Myself'));
      expect(changeMutate).toHaveBeenCalledWith({ kind: 'remove-league', userId: 'me' });
    }
  );

  it('warns before an owner changes their own role', async () => {
    (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'o2' } }, signOut });
    const ui = await render(<MembersScreen />);

    await choose(ui, 'Role for Olga Owner', 'Role for Olga Owner Scorer');
    expect(confirmDestructive).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Change your own role?' }),
      expect.any(Function)
    );
  });

  it('offers a way back when there is no league, to Settings when there is no history', async () => {
    (useLeague as jest.Mock).mockReturnValue({ ...leagueContext('viewer'), activeLeague: null });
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

  it('maps the original-owner error', async () => {
    setChange({
      isError: true,
      error: {
        code: '55000',
        message: "original owner: the league's original owner can't be demoted, removed or leave",
      },
    });
    const ui = await render(<MembersScreen />);
    expect(ui.getByText("The league's original owner can't be demoted, removed or leave.")).toBeTruthy();
  });

  it('maps a permission error', async () => {
    setChange({ isError: true, error: { code: '42501', message: 'nope' } });
    const ui = await render(<MembersScreen />);
    expect(ui.getByText("You don't have permission to do that.")).toBeTruthy();
  });
});

describe('Settings appearance', () => {
  it('shows the Appearance choices to a viewer and saves a pick', async () => {
    as('viewer');
    mockSetAppearance.mockClear();
    const ui = await render(<SettingsScreen />);
    await openSelect(ui, 'Appearance');
    for (const label of ['Match device', 'Standard', 'Dark', 'High contrast']) {
      expect(ui.getByLabelText(label)).toBeTruthy();
    }
    expect(ui.getByLabelText('Match device').props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(ui.getByLabelText('Dark'));
    expect(mockSetAppearance).toHaveBeenCalledWith('dark');
  });
});
