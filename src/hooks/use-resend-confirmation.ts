import { useState } from 'react';

import { useSession } from '@/lib/auth';

export const RESEND_SENT = 'Sent. Check your inbox.';
export const RESEND_FAILED = "Couldn't send the email. Try again in a minute.";

/**
 * Resend the sign-up confirmation email with a busy flag and a fixed result message. The
 * server's own text is never shown (it can reveal whether an address is registered).
 */
export function useResendConfirmation() {
  const { resendConfirmation } = useSession();
  const [resending, setResending] = useState(false);
  const [result, setResult] = useState<'sent' | 'failed' | null>(null);

  async function run(email: string) {
    if (resending) return;
    setResending(true);
    setResult(null);
    try {
      await resendConfirmation(email);
      setResult('sent');
    } catch {
      setResult('failed');
    } finally {
      setResending(false);
    }
  }

  return {
    resend: (email: string) => void run(email),
    resending,
    sent: result === 'sent',
    failed: result === 'failed',
    message: result === 'sent' ? RESEND_SENT : result === 'failed' ? RESEND_FAILED : null,
  };
}
