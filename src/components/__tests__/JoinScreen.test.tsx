import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import JoinScreen, { INVITE_CLOSED_MESSAGE } from '@/app/join';
import { PendingInviteRedirect } from '@/components/PendingInviteRedirect';
import { useSession } from '@/lib/auth';
import { redeemInvite, useInvitePreview } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { WRONG_EMAIL_INVITE_MESSAGE } from '@/lib/league-onboarding';
import { PENDING_INVITE_KEY } from '@/lib/pending-invite';

const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockParams: { code?: string } = {};
let mockPath = '/home';
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush, back: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  usePathname: () => mockPath,
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ redeemInvite: jest.fn(), useInvitePreview: jest.fn() }));

const refresh = jest.fn();
const setActiveLeague = jest.fn();
const preview = (data: unknown) => ({ isPending: false, isError: false, data });

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockParams = { code: 'abcd2345' };
  mockPath = '/home';
  (useLeague as jest.Mock).mockReturnValue({ refresh, setActiveLeague });
  (useInvitePreview as jest.Mock).mockReturnValue(
    preview({ leagueName: 'Sunday League', role: 'scorer', forEmail: true })
  );
  refresh.mockResolvedValue(undefined);
  setActiveLeague.mockResolvedValue(undefined);
});

describe('signed out', () => {
  beforeEach(() => (useSession as jest.Mock).mockReturnValue({ session: null, loading: false }));

  it('says what the invite is for, keeps the code, and offers sign-up and sign-in', async () => {
    const ui = await render(<JoinScreen />);

    expect(ui.getByText('Join Sunday League')).toBeTruthy();
    expect(ui.getByText("You've been invited to join Sunday League on MLLB as scorer.")).toBeTruthy();
    expect(ui.getByText(/with the email address this invite was sent to/)).toBeTruthy();
    expect(ui.getByText('Invite code: ABCD2345')).toBeTruthy();
    await waitFor(async () => expect(await AsyncStorage.getItem(PENDING_INVITE_KEY)).toBe('ABCD2345'));
    expect(useInvitePreview).toHaveBeenCalledWith('ABCD2345');

    await fireEvent.press(ui.getByLabelText('Create an account'));
    expect(mockPush).toHaveBeenCalledWith('/sign-up');
    await fireEvent.press(ui.getByLabelText('I already have an account'));
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
  });

  it('says so when the invite is closed', async () => {
    (useInvitePreview as jest.Mock).mockReturnValue(preview(null));
    const ui = await render(<JoinScreen />);
    expect(ui.getByText(INVITE_CLOSED_MESSAGE)).toBeTruthy();
    expect(ui.queryByLabelText('Create an account')).toBeNull();
  });

  it('handles a link with no code', async () => {
    mockParams = {};
    const ui = await render(<JoinScreen />);
    expect(ui.getByText('This link has no invite code in it.')).toBeTruthy();
    expect(useInvitePreview).toHaveBeenCalledWith(null);
  });
});

describe('signed in', () => {
  beforeEach(() => (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'u' } }, loading: false }));

  it('joins with one tap, opens the league and forgets the kept code', async () => {
    await AsyncStorage.setItem(PENDING_INVITE_KEY, 'ABCD2345');
    (redeemInvite as jest.Mock).mockResolvedValue({ leagueId: 'L', role: 'scorer', changed: true });
    const ui = await render(<JoinScreen />);
    await waitFor(async () => expect(await AsyncStorage.getItem(PENDING_INVITE_KEY)).toBeNull());

    await fireEvent.press(ui.getByLabelText('Join league'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/home'));
    expect(redeemInvite).toHaveBeenCalledWith('ABCD2345');
    expect(setActiveLeague).toHaveBeenCalledWith('L');
  });

  it('says when the invite was sent to another address', async () => {
    (redeemInvite as jest.Mock).mockRejectedValue({ code: '22023', message: 'this invite is for a different email address' });
    const ui = await render(<JoinScreen />);
    await fireEvent.press(ui.getByLabelText('Join league'));
    expect(await ui.findByText(WRONG_EMAIL_INVITE_MESSAGE)).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('"Not now" leaves without joining', async () => {
    const ui = await render(<JoinScreen />);
    await fireEvent.press(ui.getByLabelText('Not now'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'));
    expect(redeemInvite).not.toHaveBeenCalled();
  });
});

describe('PendingInviteRedirect', () => {
  it('goes back to the join screen with a kept code', async () => {
    await AsyncStorage.setItem(PENDING_INVITE_KEY, 'ABCD2345');
    await render(<PendingInviteRedirect />);
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith({ pathname: '/join', params: { code: 'ABCD2345' } })
    );
  });

  it('does nothing without a kept code, or when already there', async () => {
    await render(<PendingInviteRedirect />);
    await AsyncStorage.setItem(PENDING_INVITE_KEY, 'ABCD2345');
    mockPath = '/join';
    await render(<PendingInviteRedirect />);
    await new Promise((r) => setTimeout(r, 10));
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
