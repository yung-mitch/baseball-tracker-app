import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { MembershipsError } from '@/components/league/MembershipsError';
import OnboardingCreateLeague from '@/app/onboarding/create-league';
import OnboardingScreen from '@/app/onboarding/index';
import OnboardingJoin from '@/app/onboarding/join';
import CreateLeagueScreen from '@/app/league/create';
import JoinLeagueScreen from '@/app/league/join';
import { useSession } from '@/lib/auth';
import { createLeague, redeemInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';

const mockPush = jest.fn();
const mockDismissTo = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, dismissTo: mockDismissTo }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ createLeague: jest.fn(), redeemInvite: jest.fn() }));

const signOut = jest.fn();
const refresh = jest.fn();
const setActiveLeague = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  signOut.mockResolvedValue(undefined);
  refresh.mockResolvedValue(undefined);
  setActiveLeague.mockResolvedValue(undefined);
  (useSession as jest.Mock).mockReturnValue({ signOut });
  (useLeague as jest.Mock).mockReturnValue({ refresh, setActiveLeague, error: null });
  (createLeague as jest.Mock).mockResolvedValue('new-league');
  (redeemInvite as jest.Mock).mockResolvedValue({ leagueId: 'joined-league', teamId: null, role: 'viewer' });
});

describe('OnboardingScreen', () => {
  it('offers create, join and sign out', async () => {
    const ui = await render(<OnboardingScreen />);

    await fireEvent.press(ui.getByLabelText('Create a league'));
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

describe('create league form', () => {
  it('rejects a blank name without calling the server', async () => {
    const ui = await render(<OnboardingCreateLeague />);

    await fireEvent.press(ui.getByLabelText('Create league'));

    expect(ui.getByText('Enter a league name.')).toBeTruthy();
    expect(createLeague).not.toHaveBeenCalled();
  });

  it('creates with the default Eastern timezone, refreshes, activates and calls onDone', async () => {
    const ui = await render(<CreateLeagueScreen />);

    await fireEvent.changeText(ui.getByLabelText('League name'), 'Sunday League');
    await fireEvent.press(ui.getByLabelText('Create league'));

    await waitFor(() => expect(createLeague).toHaveBeenCalledWith('Sunday League', 'America/New_York'));
    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('new-league'));
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(
      setActiveLeague.mock.invocationCallOrder[0]
    );
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith('/games'));
  });

  it('uses the chosen zone, and the typed name for Other', async () => {
    const ui = await render(<OnboardingCreateLeague />);
    await fireEvent.changeText(ui.getByLabelText('League name'), 'West');

    await fireEvent.press(ui.getByLabelText('Timezone Pacific'));
    await fireEvent.press(ui.getByLabelText('Create league'));
    await waitFor(() => expect(createLeague).toHaveBeenLastCalledWith('West', 'America/Los_Angeles'));

    await fireEvent.press(ui.getByLabelText('Timezone Other'));
    await fireEvent.press(ui.getByLabelText('Create league'));
    expect(ui.getByText('Enter a timezone, for example America/Chicago.')).toBeTruthy();

    await fireEvent.changeText(ui.getByLabelText('Timezone name'), ' Europe/London ');
    await fireEvent.press(ui.getByLabelText('Create league'));
    await waitFor(() => expect(createLeague).toHaveBeenLastCalledWith('West', 'Europe/London'));
  });

  it('shows the server error and does not activate', async () => {
    (createLeague as jest.Mock).mockRejectedValue({
      code: '22023',
      message: 'unknown timezone: Mars/Base',
    });
    const ui = await render(<OnboardingCreateLeague />);
    await fireEvent.changeText(ui.getByLabelText('League name'), 'X');
    await fireEvent.press(ui.getByLabelText('Timezone Other'));
    await fireEvent.changeText(ui.getByLabelText('Timezone name'), 'Mars/Base');
    await fireEvent.press(ui.getByLabelText('Create league'));

    expect(await ui.findByText(/timezone was not recognised/i)).toBeTruthy();
    expect(setActiveLeague).not.toHaveBeenCalled();
  });

  it('stops when the leagues cannot be reloaded, and a retry only reloads', async () => {
    refresh.mockRejectedValueOnce(new Error('offline'));
    const ui = await render(<CreateLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('League name'), 'Sunday League');
    await fireEvent.press(ui.getByLabelText('Create league'));

    expect(await ui.findByText(/your leagues could not be reloaded/)).toBeTruthy();
    expect(setActiveLeague).not.toHaveBeenCalled();
    expect(mockDismissTo).not.toHaveBeenCalled();

    await fireEvent.press(ui.getByLabelText('Try again'));
    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('new-league'));
    expect(createLeague).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith('/games'));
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
