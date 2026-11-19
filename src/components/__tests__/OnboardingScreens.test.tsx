import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { MembershipsError } from '@/components/league/MembershipsError';
import Index from '@/app/index';
import OnboardingCreateLeague from '@/app/onboarding/create-league';
import OnboardingScreen from '@/app/onboarding/index';
import OnboardingJoin from '@/app/onboarding/join';
import CreateLeagueScreen from '@/app/league/create';
import JoinLeagueScreen from '@/app/league/join';
import { useSession } from '@/lib/auth';
import { redeemInvite, useCreateLeague } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { FriendlyError } from '@/lib/friendly-error';
import { LEAGUE_RELOAD_FAILED_MESSAGE } from '@/lib/league-onboarding';
import { choose } from '@/test/select-field';
import { CAMERA_DENIED_MESSAGE, NOT_AN_INVITE_MESSAGE } from '@/components/QrScanner';

const mockPush = jest.fn();
const mockDismissTo = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, dismissTo: mockDismissTo }),
  Redirect: ({ href }: { href: string }) => {
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
    return <Text>{`redirect:${href}`}</Text>;
  },
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ redeemInvite: jest.fn(), useCreateLeague: jest.fn() }));
// The camera: granted unless a test says otherwise, with a CameraView that a test can "scan" with.
let mockCameraPermission: { granted: boolean; canAskAgain: boolean } | null = { granted: true, canAskAgain: true };
const mockRequestCamera = jest.fn();
jest.mock('expo-camera', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    useCameraPermissions: () => [mockCameraPermission, mockRequestCamera],
    CameraView: ({ onBarcodeScanned }: { onBarcodeScanned: (r: { data: string }) => void }) => (
      <>
        <Pressable accessibilityLabel="scan-link" onPress={() => onBarcodeScanned({ data: 'https://x.io/join?code=qr123456' })}>
          <Text>scan</Text>
        </Pressable>
        <Pressable accessibilityLabel="scan-other" onPress={() => onBarcodeScanned({ data: 'https://example.com/menu' })}>
          <Text>other</Text>
        </Pressable>
      </>
    ),
  };
});

const signOut = jest.fn();
const refresh = jest.fn();
const setActiveLeague = jest.fn();
const createLeagueMutate = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  signOut.mockResolvedValue(undefined);
  refresh.mockResolvedValue(undefined);
  setActiveLeague.mockResolvedValue(undefined);
  createLeagueMutate.mockResolvedValue('new-league');
  (useCreateLeague as jest.Mock).mockReturnValue({ mutateAsync: createLeagueMutate, isPending: false });
  (useSession as jest.Mock).mockReturnValue({ signOut });
  (useLeague as jest.Mock).mockReturnValue({
    refresh,
    setActiveLeague,
    error: null,
  });
  (redeemInvite as jest.Mock).mockResolvedValue({ leagueId: 'joined-league', role: 'viewer', changed: true });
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

describe('create a league (onboarding)', () => {
  const fill = async (ui: Awaited<ReturnType<typeof render>>, name = 'Sunday League') => {
    await fireEvent.changeText(ui.getByLabelText('League name'), name);
  };

  it('asks for the league name and a timezone, and nothing about an organization', async () => {
    const ui = await render(<OnboardingCreateLeague />);
    expect(ui.getByLabelText('League name')).toBeTruthy();
    expect(ui.getByLabelText('Timezone: Eastern')).toBeTruthy();
    expect(ui.queryByLabelText('Organization name')).toBeNull();
  });

  it('rejects a blank league name without calling the server', async () => {
    const ui = await render(<OnboardingCreateLeague />);

    await fireEvent.press(ui.getByLabelText('Create league'));
    expect(ui.getByText('Enter a league name.')).toBeTruthy();
    expect(createLeagueMutate).not.toHaveBeenCalled();
  });

  it('creates the league with the default Eastern timezone and makes it the active one (landing on Home)', async () => {
    const ui = await render(<OnboardingCreateLeague />);
    await fill(ui);
    await fireEvent.press(ui.getByLabelText('Create league'));

    await waitFor(() =>
      expect(createLeagueMutate).toHaveBeenCalledWith({
        name: 'Sunday League',
        timezone: 'America/New_York',
      })
    );
    // Active league set: the root layout's gate then swaps onboarding for the app, whose index
    // route redirects to Home.
    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('new-league'));
  });

  it('uses the chosen zone, and the typed name for Other', async () => {
    const ui = await render(<OnboardingCreateLeague />);
    await fill(ui, 'West');

    await choose(ui, 'Timezone', 'Timezone Pacific');
    await fireEvent.press(ui.getByLabelText('Create league'));
    await waitFor(() =>
      expect(createLeagueMutate).toHaveBeenLastCalledWith(
        expect.objectContaining({ timezone: 'America/Los_Angeles' })
      )
    );

    await choose(ui, 'Timezone', 'Timezone Other');
    await fireEvent.press(ui.getByLabelText('Create league'));
    expect(ui.getByText('Enter a timezone, for example America/Chicago.')).toBeTruthy();

    await fireEvent.changeText(ui.getByLabelText('Timezone name'), ' Europe/London ');
    await fireEvent.press(ui.getByLabelText('Create league'));
    await waitFor(() =>
      expect(createLeagueMutate).toHaveBeenLastCalledWith(
        expect.objectContaining({ timezone: 'Europe/London' })
      )
    );
  });

  it('shows the server error in plain words and activates nothing', async () => {
    createLeagueMutate.mockRejectedValue({ code: '22023', message: 'unknown timezone: Mars/Base' });
    const ui = await render(<OnboardingCreateLeague />);
    await fill(ui, 'X');
    await choose(ui, 'Timezone', 'Timezone Other');
    await fireEvent.changeText(ui.getByLabelText('Timezone name'), 'Mars/Base');
    await fireEvent.press(ui.getByLabelText('Create league'));

    expect(await ui.findByText(/timezone was not recognised/i)).toBeTruthy();
    expect(setActiveLeague).not.toHaveBeenCalled();
  });

  it('stops when the leagues cannot be reloaded, and a retry only reloads (never creates twice)', async () => {
    createLeagueMutate.mockRejectedValueOnce(new FriendlyError(LEAGUE_RELOAD_FAILED_MESSAGE));
    const ui = await render(<OnboardingCreateLeague />);
    await fill(ui);
    await fireEvent.press(ui.getByLabelText('Create league'));

    expect(await ui.findByText(/your leagues could not be reloaded/)).toBeTruthy();

    await fireEvent.press(ui.getByLabelText('Try again'));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(createLeagueMutate).toHaveBeenCalledTimes(1);
  });
});

describe('join league form', () => {
  beforeEach(() => {
    mockCameraPermission = { granted: true, canAskAgain: true };
  });

  it('scans an invite QR code into the code field, then joins on tap', async () => {
    const ui = await render(<JoinLeagueScreen />);

    await fireEvent.press(ui.getByLabelText('Scan QR code'));
    await fireEvent.press(ui.getByLabelText('scan-other'));
    expect(ui.getByText(NOT_AN_INVITE_MESSAGE)).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('scan-link'));

    expect(ui.queryByLabelText('scan-link')).toBeNull();
    expect(ui.getByLabelText('Invite code').props.value).toBe('QR123456');
    expect(ui.getByText('Scanned code QR123456. Tap Join league to join.')).toBeTruthy();
    expect(redeemInvite).not.toHaveBeenCalled();
    await fireEvent.press(ui.getByLabelText('Join league'));
    await waitFor(() => expect(redeemInvite).toHaveBeenCalledWith('QR123456'));
  });

  it('asks for the camera, and says what to do when it is blocked', async () => {
    mockCameraPermission = { granted: false, canAskAgain: false };
    const ui = await render(<OnboardingJoin />);

    await fireEvent.press(ui.getByLabelText('Scan QR code'));
    expect(ui.getByText(CAMERA_DENIED_MESSAGE)).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Allow camera'));
    expect(mockRequestCamera).toHaveBeenCalled();
  });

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

describe('join with a code', () => {
  it('opens the league the code granted', async () => {
    (redeemInvite as jest.Mock).mockResolvedValue({ leagueId: 'other-league', role: 'scorer', changed: true });
    const ui = await render(<JoinLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('Invite code'), 'abc');
    await fireEvent.press(ui.getByLabelText('Join league'));

    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('other-league'));
  });
});

describe('create another league (from Settings)', () => {
  it('creates the league, switches to it and goes Home', async () => {
    const ui = await render(<CreateLeagueScreen />);
    await fireEvent.changeText(ui.getByLabelText('League name'), 'Second League');
    await fireEvent.press(ui.getByLabelText('Create league'));

    await waitFor(() =>
      expect(createLeagueMutate).toHaveBeenCalledWith({ name: 'Second League', timezone: 'America/New_York' })
    );
    await waitFor(() => expect(setActiveLeague).toHaveBeenCalledWith('new-league'));
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith('/home'));
  });
});

describe('the app entry point', () => {
  it('opens on Home', async () => {
    const ui = await render(<Index />);
    expect(ui.getByText('redirect:/home')).toBeTruthy();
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
