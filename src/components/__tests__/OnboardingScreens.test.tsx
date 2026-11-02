import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { MembershipsError } from '@/components/league/MembershipsError';
import OnboardingCreateLeague from '@/app/onboarding/create-league';
import OnboardingScreen from '@/app/onboarding/index';
import OnboardingJoin from '@/app/onboarding/join';
import JoinLeagueScreen from '@/app/league/join';
import { useSession } from '@/lib/auth';
import { redeemInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { createOrganizationWithLeague } from '@/lib/organization-api';

const mockPush = jest.fn();
const mockDismissTo = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, dismissTo: mockDismissTo }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ redeemInvite: jest.fn() }));
jest.mock('@/lib/organization-api', () => ({ createOrganizationWithLeague: jest.fn() }));

const signOut = jest.fn();
const refresh = jest.fn();
const setActiveLeague = jest.fn();
const setActiveOrganization = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  signOut.mockResolvedValue(undefined);
  refresh.mockResolvedValue(undefined);
  setActiveLeague.mockResolvedValue(undefined);
  setActiveOrganization.mockResolvedValue(undefined);
  (useSession as jest.Mock).mockReturnValue({ signOut });
  (useLeague as jest.Mock).mockReturnValue({
    refresh,
    setActiveLeague,
    setActiveOrganization,
    activeOrganization: { id: 'O', name: 'Sunday Org', role: 'owner' },
    error: null,
  });
  (createOrganizationWithLeague as jest.Mock).mockResolvedValue({
    organizationId: 'new-org',
    leagueId: 'new-league',
  });
  (redeemInvite as jest.Mock).mockResolvedValue({ leagueId: 'joined-league', teamId: null, role: 'viewer' });
});

describe('OnboardingScreen', () => {
  it('offers create, join and sign out', async () => {
    const ui = await render(<OnboardingScreen />);

    await fireEvent.press(ui.getByLabelText('Create your organization'));
    expect(mockPush).toHaveBeenLastCalledWith('/onboarding/create-league');

    await fireEvent.press(ui.getByLabelText('Join with an invite code'));
    expect(mockPush).toHaveBeenLastCalledWith('/onboarding/join');

    await fireEvent.press(ui.getByLabelText('Sign out'));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
  });

  it('shows an error when sign out fails', async () => {
    signOut.mockRejectedValue(new Error('offline'));
    const ui = await render(<OnboardingScreen />);

    await fireEvent.press(ui.getByLabelText('Sign out'));
    expect(await ui.findByText('offline')).toBeTruthy();
  });
});

describe('create your organization (onboarding)', () => {
  const fill = async (ui: Awaited<ReturnType<typeof render>>, org = 'Sunday Org', league = 'Sunday League') => {
    await fireEvent.changeText(ui.getByLabelText('Organization name'), org);
    await fireEvent.changeText(ui.getByLabelText('First league name'), league);
  };

  it('asks for the organization, its first league and a timezone', async () => {
    const ui = await render(<OnboardingCreateLeague />);
    expect(ui.getByLabelText('Organization name')).toBeTruthy();
    expect(ui.getByLabelText('First league name')).toBeTruthy();
    expect(ui.getByLabelText('Timezone Eastern')).toBeTruthy();
  });

  it('rejects a blank organization or league name without calling the server', async () => {
    const ui = await render(<OnboardingCreateLeague />);

    await fireEvent.press(ui.getByLabelText('Create organization'));
    expect(ui.getByText('Enter an organization name.')).toBeTruthy();

    await fireEvent.changeText(ui.getByLabelText('Organization name'), 'Sunday Org');
    await fireEvent.press(ui.getByLabelText('Create organization'));
    expect(ui.getByText('Enter a league name.')).toBeTruthy();
    expect(createOrganizationWithLeague).not.toHaveBeenCalled();
  });

  it('creates the organization and its league together, with the default Eastern timezone, then reloads', async () => {
    const ui = await render(<OnboardingCreateLeague />);
    await fill(ui);
    await fireEvent.press(ui.getByLabelText('Create organization'));

    await waitFor(() =>
      expect(createOrganizationWithLeague).toHaveBeenCalledWith({
        organizationName: 'Sunday Org',
        leagueName: 'Sunday League',
        timezone: 'America/New_York',
      })
    );
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    // The new organization and league are the user's only ones: they activate by themselves, so
    // nothing else is switched here.
    expect(setActiveLeague).not.toHaveBeenCalled();
    expect(setActiveOrganization).not.toHaveBeenCalled();
  });

  it('uses the chosen zone, and the typed name for Other', async () => {
    const ui = await render(<OnboardingCreateLeague />);
    await fill(ui, 'West Org', 'West');

    await fireEvent.press(ui.getByLabelText('Timezone Pacific'));
    await fireEvent.press(ui.getByLabelText('Create organization'));
    await waitFor(() =>
      expect(createOrganizationWithLeague).toHaveBeenLastCalledWith(
        expect.objectContaining({ timezone: 'America/Los_Angeles' })
      )
    );

    await fireEvent.press(ui.getByLabelText('Timezone Other'));
    await fireEvent.press(ui.getByLabelText('Create organization'));
    expect(ui.getByText('Enter a timezone, for example America/Chicago.')).toBeTruthy();

    await fireEvent.changeText(ui.getByLabelText('Timezone name'), ' Europe/London ');
    await fireEvent.press(ui.getByLabelText('Create organization'));
    await waitFor(() =>
      expect(createOrganizationWithLeague).toHaveBeenLastCalledWith(
        expect.objectContaining({ timezone: 'Europe/London' })
      )
    );
  });

  it('shows the server error in plain words and does not reload', async () => {
    (createOrganizationWithLeague as jest.Mock).mockRejectedValue({
      code: '22023',
      message: 'unknown timezone: Mars/Base',
    });
    const ui = await render(<OnboardingCreateLeague />);
    await fill(ui, 'X', 'X');
    await fireEvent.press(ui.getByLabelText('Timezone Other'));
    await fireEvent.changeText(ui.getByLabelText('Timezone name'), 'Mars/Base');
    await fireEvent.press(ui.getByLabelText('Create organization'));

    expect(await ui.findByText(/timezone was not recognised/i)).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('stops when the leagues cannot be reloaded, and a retry only reloads', async () => {
    refresh.mockRejectedValueOnce(new Error('offline'));
    const ui = await render(<OnboardingCreateLeague />);
    await fill(ui);
    await fireEvent.press(ui.getByLabelText('Create organization'));

    expect(await ui.findByText(/your leagues could not be reloaded/)).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Try again'));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(createOrganizationWithLeague).toHaveBeenCalledTimes(1);
  });
});

describe('join league form', () => {
  it('requires a code', async () => {
    const ui = await render(<OnboardingJoin />);

    await fireEvent.press(ui.getByLabelText('Join league'));

    expect(ui.getByText('Enter the invite code.')).toBeTruthy();
    expect(redeemInvite).not.toHaveBeenCalled();
  });

  it('redeems the uppercased, trimmed code, activates the league and calls onDone', async () => {
    const ui = await render(<JoinLeagueScreen />);

    await fireEvent.changeText(ui.getByLabelText('Invite code'), '  ab12cd ');
    await fireEvent.press(ui.getByLabelText('Join league'));

    await waitFor(() => expect(redeemInvite).toHaveBeenCalledWith('AB12CD'));
    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('joined-league'));
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(
      setActiveLeague.mock.invocationCallOrder[0]
    );
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith('/games'));
  });

  it('maps 22023 to the friendly message', async () => {
    (redeemInvite as jest.Mock).mockRejectedValue({ code: '22023', message: 'this invite has expired' });
    const ui = await render(<OnboardingJoin />);

    await fireEvent.changeText(ui.getByLabelText('Invite code'), 'old');
    await fireEvent.press(ui.getByLabelText('Join league'));

    expect(await ui.findByText('That code is invalid, expired or used up')).toBeTruthy();
    expect(setActiveLeague).not.toHaveBeenCalled();
  });

  it('shows the fallback, not the raw text, for other errors', async () => {
    (redeemInvite as jest.Mock).mockRejectedValue(new Error('network down'));
    const ui = await render(<OnboardingJoin />);

    await fireEvent.changeText(ui.getByLabelText('Invite code'), 'abc');
    await fireEvent.press(ui.getByLabelText('Join league'));

    expect(await ui.findByText('Could not join the league.')).toBeTruthy();
    expect(ui.queryByText('network down')).toBeNull();
  });

  it('stops when the leagues cannot be reloaded, and a retry does not redeem again', async () => {
    refresh.mockRejectedValueOnce(new Error('offline'));
    const ui = await render(<JoinLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('Invite code'), 'ab12cd');
    await fireEvent.press(ui.getByLabelText('Join league'));

    expect(await ui.findByText(/your leagues could not be reloaded/)).toBeTruthy();
    expect(setActiveLeague).not.toHaveBeenCalled();
    expect(mockDismissTo).not.toHaveBeenCalled();

    await fireEvent.press(ui.getByLabelText('Try again'));
    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('joined-league'));
    expect(redeemInvite).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith('/games'));
  });
});

describe('join with an organization-aware code', () => {
  it('opens the organization an organization invite granted (it has no league)', async () => {
    (redeemInvite as jest.Mock).mockResolvedValue({
      organizationId: 'O2',
      leagueId: null,
      teamId: null,
      role: 'admin',
    });
    const ui = await render(<JoinLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('Invite code'), 'orgcode');
    await fireEvent.press(ui.getByLabelText('Join league'));

    await waitFor(() => expect(setActiveOrganization).toHaveBeenCalledWith('O2', undefined));
    expect(setActiveLeague).not.toHaveBeenCalled();
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith('/games'));
  });

  it('switches to the other organization and lands on the joined league', async () => {
    (redeemInvite as jest.Mock).mockResolvedValue({
      organizationId: 'O2',
      leagueId: 'other-league',
      teamId: null,
      role: 'viewer',
    });
    const ui = await render(<JoinLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('Invite code'), 'abc');
    await fireEvent.press(ui.getByLabelText('Join league'));

    await waitFor(() => expect(setActiveOrganization).toHaveBeenCalledWith('O2', 'other-league'));
    expect(setActiveLeague).not.toHaveBeenCalled();
  });

  it('activates the league directly when it is in the active organization', async () => {
    (redeemInvite as jest.Mock).mockResolvedValue({
      organizationId: 'O',
      leagueId: 'same-org-league',
      teamId: null,
      role: 'viewer',
    });
    const ui = await render(<JoinLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('Invite code'), 'abc');
    await fireEvent.press(ui.getByLabelText('Join league'));

    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('same-org-league'));
    expect(setActiveOrganization).not.toHaveBeenCalled();
  });

  it('says when viewer invites were turned off for the code', async () => {
    (redeemInvite as jest.Mock).mockRejectedValue({
      code: '55000',
      message: 'viewer invites are turned off for this team',
    });
    const ui = await render(<JoinLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('Invite code'), 'abc');
    await fireEvent.press(ui.getByLabelText('Join league'));

    expect(await ui.findByText(/Viewer invites are turned off for this team/)).toBeTruthy();
  });
});

describe('MembershipsError', () => {
  it('shows the error with Retry and Sign out', async () => {
    (useLeague as jest.Mock).mockReturnValue({
      refresh,
      error: new Error('Could not load your leagues. offline'),
    });
    const ui = await render(<MembershipsError />);

    expect(ui.getByText('Could not load your leagues. offline')).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Retry'));
    await waitFor(() => expect(refresh).toHaveBeenCalled());

    await fireEvent.press(ui.getByLabelText('Sign out'));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
  });
});

describe('MembershipsError retry', () => {
  it('stays usable when the retry fails again', async () => {
    refresh.mockRejectedValue(new Error('still offline'));
    (useLeague as jest.Mock).mockReturnValue({ refresh, error: new Error('offline') });
    const ui = await render(<MembershipsError />);

    await fireEvent.press(ui.getByLabelText('Retry'));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    // No unhandled rejection; the button is ready for another try.
    await waitFor(() => expect(ui.getByLabelText('Retry')).toBeEnabled());
  });
});
