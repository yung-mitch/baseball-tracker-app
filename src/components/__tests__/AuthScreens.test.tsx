import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Keyboard } from 'react-native';

import ForgotPasswordScreen from '@/app/(auth)/forgot-password';
import SignInScreen from '@/app/(auth)/sign-in';
import SignUpScreen from '@/app/(auth)/sign-up';
import ConfirmEmailScreen from '@/app/confirm-email';
import ResetPasswordScreen from '@/app/reset-password';
import { useSession } from '@/lib/auth';
import { CONFIRMED_MESSAGE } from '@/lib/confirmation-links';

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
  useGlobalSearchParams: () => ({}),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));

const signIn = jest.fn();
const signUp = jest.fn();
const requestPasswordReset = jest.fn();
const updatePassword = jest.fn();
const endPasswordRecovery = jest.fn();
const signOut = jest.fn();
const endEmailConfirmation = jest.fn();
const resendConfirmation = jest.fn();

function recovering(passwordRecovery: unknown, session: unknown = { user: { id: 'u1' } }) {
  (useSession as jest.Mock).mockReturnValue({
    passwordRecovery,
    session,
    updatePassword,
    endPasswordRecovery,
    signOut,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true;
  (useSession as jest.Mock).mockReturnValue({
    signIn,
    signUp,
    requestPasswordReset,
    resendConfirmation,
  });
  signUp.mockReset();
  signIn.mockReset();
  resendConfirmation.mockReset();
  requestPasswordReset.mockReset();
  signUp.mockResolvedValue({ needsEmailConfirmation: false });
  requestPasswordReset.mockResolvedValue(undefined);
  updatePassword.mockReset();
  updatePassword.mockResolvedValue(undefined);
  signOut.mockReset();
  signOut.mockResolvedValue(undefined);
});

describe('SignInScreen links', () => {
  it('opens sign-up and forgot-password', async () => {
    const { getByLabelText } = await render(<SignInScreen />);

    await fireEvent.press(getByLabelText('Create account'));
    expect(mockPush).toHaveBeenLastCalledWith('/sign-up');

    await fireEvent.press(getByLabelText('Forgot password?'));
    expect(mockPush).toHaveBeenLastCalledWith('/forgot-password');
  });
});

describe('tapping away from the text fields', () => {
  it('dismisses the keyboard on sign-in', async () => {
    const spy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    const ui = await render(<SignInScreen />);
    await fireEvent.press(ui.getByTestId('dismiss-keyboard'));
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('dismisses the keyboard on sign-up', async () => {
    const spy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    const ui = await render(<SignUpScreen />);
    await fireEvent.press(ui.getByTestId('dismiss-keyboard'));
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('SignUpScreen', () => {
  async function fill(
    ui: Awaited<ReturnType<typeof render>>,
    values: { name?: string; email?: string; password?: string; confirm?: string }
  ) {
    const { getByLabelText } = ui;
    await fireEvent.changeText(getByLabelText('Name'), values.name ?? 'Pat Coach');
    await fireEvent.changeText(getByLabelText('Email'), values.email ?? 'pat@example.test');
    await fireEvent.changeText(getByLabelText('Password'), values.password ?? 'secret1');
    await fireEvent.changeText(getByLabelText('Confirm password'), values.confirm ?? 'secret1');
  }

  it('submits the form values to signUp', async () => {
    const ui = await render(<SignUpScreen />);
    await fill(ui, {});
    await fireEvent.press(ui.getByLabelText('Create account', { exact: true }));

    await waitFor(() =>
      expect(signUp).toHaveBeenCalledWith('pat@example.test', 'secret1', 'Pat Coach')
    );
    expect(ui.queryByText('Check your email')).toBeNull();
  });

  it('shows a validation error and does not call signUp when passwords differ', async () => {
    const ui = await render(<SignUpScreen />);
    await fill(ui, { confirm: 'different' });
    await fireEvent.press(ui.getByLabelText('Create account', { exact: true }));

    expect(ui.getByText('Passwords do not match.')).toBeTruthy();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('rejects a too-short password and a blank name', async () => {
    const ui = await render(<SignUpScreen />);
    await fill(ui, { password: '12345', confirm: '12345' });
    await fireEvent.press(ui.getByLabelText('Create account', { exact: true }));
    expect(ui.getByText('Password must be at least 6 characters.')).toBeTruthy();

    await fill(ui, { name: '   ' });
    await fireEvent.press(ui.getByLabelText('Create account', { exact: true }));
    expect(ui.getByText('Enter your name.')).toBeTruthy();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('shows the error from signUp', async () => {
    signUp.mockRejectedValue(new Error('User already registered'));
    const ui = await render(<SignUpScreen />);
    await fill(ui, {});
    await fireEvent.press(ui.getByLabelText('Create account', { exact: true }));

    expect(await ui.findByText('User already registered')).toBeTruthy();
  });

  it('shows "check your email" when no session comes back', async () => {
    signUp.mockResolvedValue({ needsEmailConfirmation: true });
    const ui = await render(<SignUpScreen />);
    await fill(ui, {});
    await fireEvent.press(ui.getByLabelText('Create account', { exact: true }));

    expect(await ui.findByText('Check your email')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Back to sign in'));
    expect(mockBack).toHaveBeenCalled();
  });

  it('goes back to sign-in, or replaces it when there is nothing to go back to', async () => {
    const ui = await render(<SignUpScreen />);
    await fireEvent.press(ui.getByLabelText('I already have an account'));
    expect(mockBack).toHaveBeenCalledTimes(1);

    mockCanGoBack = false;
    await fireEvent.press(ui.getByLabelText('I already have an account'));
    expect(mockReplace).toHaveBeenCalledWith('/sign-in');
  });
});

describe('ForgotPasswordScreen', () => {
  it('requests a reset and shows a confirmation', async () => {
    const ui = await render(<ForgotPasswordScreen />);
    await fireEvent.changeText(ui.getByLabelText('Email'), 'pat@example.test');
    await fireEvent.press(ui.getByLabelText('Send reset link'));

    await waitFor(() => expect(requestPasswordReset).toHaveBeenCalledWith('pat@example.test'));
    expect(await ui.findByText(/we sent a link to reset the password/)).toBeTruthy();
    // PKCE without a flow id: only the newest request's link works, and only on this device.
    expect(ui.getByText(/only the most recent email works/)).toBeTruthy();
    expect(ui.getByText(/open it on this device/)).toBeTruthy();
  });

  it('tells the person to check their email, names the address and swaps the form for a way back', async () => {
    const ui = await render(<ForgotPasswordScreen />);
    await fireEvent.changeText(ui.getByLabelText('Email'), ' pat@example.test ');
    await fireEvent.press(ui.getByLabelText('Send reset link'));

    expect(await ui.findByText(/If an account exists for pat@example.test, we sent a link/)).toBeTruthy();
    expect(ui.getByText(/Check your email./)).toBeTruthy();
    expect(ui.queryByLabelText('Send reset link')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Back to sign in'));
    expect(mockBack).toHaveBeenCalled();
  });

  it('requires an email', async () => {
    const ui = await render(<ForgotPasswordScreen />);
    await fireEvent.press(ui.getByLabelText('Send reset link'));

    expect(ui.getByText('Enter your email.')).toBeTruthy();
    expect(requestPasswordReset).not.toHaveBeenCalled();
  });

  it('shows the error from the reset request', async () => {
    requestPasswordReset.mockRejectedValue(new Error('rate limited'));
    const ui = await render(<ForgotPasswordScreen />);
    await fireEvent.changeText(ui.getByLabelText('Email'), 'pat@example.test');
    await fireEvent.press(ui.getByLabelText('Send reset link'));

    expect(await ui.findByText('rate limited')).toBeTruthy();
  });
});

describe('ResetPasswordScreen', () => {
  async function fill(ui: Awaited<ReturnType<typeof render>>, password: string, confirm = password) {
    await fireEvent.changeText(ui.getByLabelText('New password'), password);
    await fireEvent.changeText(ui.getByLabelText('Confirm new password'), confirm);
  }

  it('shows a spinner while the link is checked', async () => {
    recovering({ status: 'verifying' }, null);
    const ui = await render(<ResetPasswordScreen />);

    expect(ui.getByLabelText('Loading')).toBeTruthy();
    expect(ui.queryByLabelText('New password')).toBeNull();
  });

  it('lets the user leave while the link is checked', async () => {
    recovering({ status: 'verifying' }, null);
    const ui = await render(<ResetPasswordScreen />);

    await fireEvent.press(ui.getByLabelText('Back to sign in'));
    expect(endPasswordRecovery).toHaveBeenCalled();
  });

  it('saves a valid, confirmed new password', async () => {
    recovering({ status: 'ready' });
    const ui = await render(<ResetPasswordScreen />);
    await fill(ui, 'newpass1');
    await fireEvent.press(ui.getByLabelText('Save password'));

    await waitFor(() => expect(updatePassword).toHaveBeenCalledWith('newpass1'));
  });

  it('checks the length and the confirmation like sign-up', async () => {
    recovering({ status: 'ready' });
    const ui = await render(<ResetPasswordScreen />);

    await fill(ui, 'abc');
    await fireEvent.press(ui.getByLabelText('Save password'));
    expect(ui.getByText('Password must be at least 6 characters.')).toBeTruthy();

    await fill(ui, 'secret1', 'secret2');
    await fireEvent.press(ui.getByLabelText('Save password'));
    expect(ui.getByText('Passwords do not match.')).toBeTruthy();
    expect(updatePassword).not.toHaveBeenCalled();
  });

  it('shows the server error and lets the user try again', async () => {
    updatePassword.mockRejectedValueOnce(new Error('New password should be different from the old password.'));
    recovering({ status: 'ready' });
    const ui = await render(<ResetPasswordScreen />);
    await fill(ui, 'secret1');
    await fireEvent.press(ui.getByLabelText('Save password'));

    expect(await ui.findByText('New password should be different from the old password.')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Save password'));
    await waitFor(() => expect(updatePassword).toHaveBeenCalledTimes(2));
  });

  it('can cancel by signing out', async () => {
    recovering({ status: 'ready' });
    const ui = await render(<ResetPasswordScreen />);
    await fireEvent.press(ui.getByLabelText('Cancel and sign out'));

    await waitFor(() => expect(signOut).toHaveBeenCalled());
    expect(updatePassword).not.toHaveBeenCalled();
  });

  it('explains a link that did not work and goes back to sign in', async () => {
    recovering({ status: 'failed', message: 'This reset link is invalid or has expired.' }, null);
    const ui = await render(<ResetPasswordScreen />);

    expect(ui.getByText('This reset link is invalid or has expired.')).toBeTruthy();
    expect(ui.queryByLabelText('New password')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Back to sign in'));
    expect(endPasswordRecovery).toHaveBeenCalled();
  });

  it('offers Continue instead when the user is still signed in', async () => {
    recovering({ status: 'failed', message: 'nope' });
    const ui = await render(<ResetPasswordScreen />);

    await fireEvent.press(ui.getByLabelText('Continue'));
    expect(endPasswordRecovery).toHaveBeenCalled();
  });
});

describe('ConfirmEmailScreen', () => {
  function confirming(emailConfirmation: unknown, session: unknown = null) {
    (useSession as jest.Mock).mockReturnValue({
      emailConfirmation,
      session,
      endEmailConfirmation,
    });
  }

  it('shows a spinner while the link is checked', async () => {
    confirming({ status: 'verifying' });
    const ui = await render(<ConfirmEmailScreen />);

    expect(ui.getByLabelText('Loading')).toBeTruthy();
  });

  it('says the email is confirmed and offers Sign in', async () => {
    confirming({ status: 'confirmed' });
    const ui = await render(<ConfirmEmailScreen />);

    expect(ui.getByText('Email confirmed')).toBeTruthy();
    expect(ui.getByText(CONFIRMED_MESSAGE)).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Sign in'));
    expect(endEmailConfirmation).toHaveBeenCalled();
  });

  it('offers Continue instead when a session exists', async () => {
    confirming({ status: 'confirmed' }, { user: { id: 'u1' } });
    const ui = await render(<ConfirmEmailScreen />);

    expect(ui.queryByLabelText('Sign in')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Continue'));
    expect(endEmailConfirmation).toHaveBeenCalled();
  });

  it('explains a link that did not work and goes back to sign in', async () => {
    confirming({ status: 'failed', message: 'This confirmation link is invalid.' });
    const ui = await render(<ConfirmEmailScreen />);

    expect(ui.getByText('Confirm email')).toBeTruthy();
    expect(ui.getByText('This confirmation link is invalid.')).toBeTruthy();
    await fireEvent.press(ui.getByLabelText('Back to sign in'));
    expect(endEmailConfirmation).toHaveBeenCalled();
  });
});

describe('ConfirmEmailScreen failed state with a session', () => {
  it('offers Continue instead of Back to sign in', async () => {
    (useSession as jest.Mock).mockReturnValue({
      emailConfirmation: { status: 'failed', message: 'This confirmation link is invalid.' },
      session: { user: { id: 'u1' } },
      endEmailConfirmation,
    });
    const ui = await render(<ConfirmEmailScreen />);

    expect(ui.queryByLabelText('Back to sign in')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Continue'));
    expect(endEmailConfirmation).toHaveBeenCalled();
  });
});

describe('resending the confirmation email', () => {
  it('sign-up: resends to the entered address and says it was sent', async () => {
    signUp.mockResolvedValue({ needsEmailConfirmation: true });
    resendConfirmation.mockResolvedValue(undefined);
    const ui = await render(<SignUpScreen />);
    await fireEvent.changeText(ui.getByLabelText('Name'), 'Pat Coach');
    await fireEvent.changeText(ui.getByLabelText('Email'), 'pat@example.test');
    await fireEvent.changeText(ui.getByLabelText('Password'), 'secret1');
    await fireEvent.changeText(ui.getByLabelText('Confirm password'), 'secret1');
    await fireEvent.press(ui.getByLabelText('Create account', { exact: true }));
    await ui.findByText('Check your email');

    await fireEvent.press(ui.getByLabelText('Resend email'));

    await waitFor(() => expect(resendConfirmation).toHaveBeenCalledWith('pat@example.test'));
    const sent = await ui.findByText('Sent. Check your inbox.');
    expect(sent.props.accessibilityLiveRegion).toBe('polite');
  });

  it('sign-up: shows fixed wording, not the server text, when the resend fails', async () => {
    signUp.mockResolvedValue({ needsEmailConfirmation: true });
    resendConfirmation.mockRejectedValue(new Error('email rate limit exceeded'));
    const ui = await render(<SignUpScreen />);
    await fireEvent.changeText(ui.getByLabelText('Name'), 'Pat Coach');
    await fireEvent.changeText(ui.getByLabelText('Email'), 'pat@example.test');
    await fireEvent.changeText(ui.getByLabelText('Password'), 'secret1');
    await fireEvent.changeText(ui.getByLabelText('Confirm password'), 'secret1');
    await fireEvent.press(ui.getByLabelText('Create account', { exact: true }));
    await ui.findByText('Check your email');

    await fireEvent.press(ui.getByLabelText('Resend email'));

    expect(
      await ui.findByText("Couldn't send the email. Try again in a minute.")
    ).toBeTruthy();
    expect(ui.queryByText(/rate limit/)).toBeNull();
  });

  async function signInUnconfirmed(ui: Awaited<ReturnType<typeof render>>) {
    signIn.mockRejectedValue(Object.assign(new Error('Email not confirmed'), { code: 'email_not_confirmed' }));
    await fireEvent.changeText(ui.getByPlaceholderText('Email'), ' pat@example.test ');
    await fireEvent.changeText(ui.getByPlaceholderText('Password'), 'secret1');
    await fireEvent.press(ui.getByRole('button', { name: 'Sign in' }));
  }

  it('sign-in: an unconfirmed email gets guidance and a resend button', async () => {
    resendConfirmation.mockResolvedValue(undefined);
    const ui = await render(<SignInScreen />);
    await signInUnconfirmed(ui);

    expect(
      await ui.findByText('Confirm your email first. Check your inbox for the link.')
    ).toBeTruthy();
    expect(ui.queryByText('Email not confirmed')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Resend confirmation email'));
    await waitFor(() => expect(resendConfirmation).toHaveBeenCalledWith('pat@example.test'));
    const sent = await ui.findByText('Sent. Check your inbox.');
    expect(sent.props.accessibilityLiveRegion).toBe('polite');
  });

  it('sign-in: shows fixed wording when the resend fails', async () => {
    resendConfirmation.mockRejectedValue(new Error('boom'));
    const ui = await render(<SignInScreen />);
    await signInUnconfirmed(ui);
    await ui.findByText('Confirm your email first. Check your inbox for the link.');

    await fireEvent.press(ui.getByLabelText('Resend confirmation email'));

    expect(
      await ui.findByText("Couldn't send the email. Try again in a minute.")
    ).toBeTruthy();
    expect(ui.queryByText('boom')).toBeNull();
  });

  it('sign-in: other errors show their message and no resend button', async () => {
    signIn.mockRejectedValue(new Error('Invalid login credentials'));
    const ui = await render(<SignInScreen />);
    await fireEvent.changeText(ui.getByPlaceholderText('Email'), 'pat@example.test');
    await fireEvent.changeText(ui.getByPlaceholderText('Password'), 'secret1');
    await fireEvent.press(ui.getByRole('button', { name: 'Sign in' }));

    expect(await ui.findByText('Invalid login credentials')).toBeTruthy();
    expect(ui.queryByLabelText('Resend confirmation email')).toBeNull();
  });
});
