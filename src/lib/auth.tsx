import type { Session } from '@supabase/supabase-js';
import { createContext, use, useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react';

import { queryClient } from '@/lib/query-client';
import { supabase } from '@/lib/supabase';

type AuthContextValue = {
  session: Session | null;
  loading: boolean;
  signIn(email: string, password: string): Promise<void>;
  /**
   * Creates an account. With email confirmations off a session comes back and the auth listener
   * signs the user in; otherwise `needsEmailConfirmation` is true and they must confirm first.
   */
  signUp(
    email: string,
    password: string,
    displayName: string
  ): Promise<{ needsEmailConfirmation: boolean }>;
  requestPasswordReset(email: string): Promise<void>;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    // The user the cache currently belongs to, to spot a direct switch from user A to user B.
    let cacheUserId: string | null = null;

    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!active) return;
      const nextUserId = next?.user.id ?? null;
      // Signed out (here, on another tab, or the session expired), or a different user signed
      // in without a sign-out in between: drop the last user's data.
      if (!next || (cacheUserId !== null && nextUserId !== cacheUserId)) queryClient.clear();
      cacheUserId = nextUserId;
      setSession(next);
      setLoading(false);
    });

    supabase.auth
      .getSession()
      .then(({ data: { session: initial } }) => {
        if (!active) return;
        // An auth event may already have delivered a newer session; keep it.
        cacheUserId ??= initial?.user.id ?? null;
        setSession((current) => current ?? initial);
      })
      .catch(() => {
        // Treat an unreadable stored session as signed out.
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, []);

  const signUp = useCallback(async (email: string, password: string, displayName: string) => {
    // The on_auth_user_created trigger copies display_name from the user metadata into the profile.
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { display_name: displayName.trim() } },
    });
    if (error) throw error;
    return { needsEmailConfirmation: !data.session };
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
    if (error) throw error;
  }, []);

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    // Nothing cached for this user may be shown to the next one.
    queryClient.clear();
  }, []);

  const value = useMemo(
    () => ({ session, loading, signIn, signUp, requestPasswordReset, signOut }),
    [session, loading, signIn, signUp, requestPasswordReset, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useSession(): AuthContextValue {
  const value = use(AuthContext);
  if (!value) {
    throw new Error('useSession must be used within an <AuthProvider />');
  }
  return value;
}
