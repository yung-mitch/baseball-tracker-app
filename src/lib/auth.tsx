import type { Session } from '@supabase/supabase-js';
import { createContext, use, useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react';

import { queryClient } from '@/lib/query-client';
import { supabase } from '@/lib/supabase';

type AuthContextValue = {
  session: Session | null;
  loading: boolean;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!active) return;
      // Signed out (here, on another tab, or the session expired): drop the last user's data.
      if (!next) queryClient.clear();
      setSession(next);
      setLoading(false);
    });

    supabase.auth
      .getSession()
      .then(({ data: { session: initial } }) => {
        if (!active) return;
        // An auth event may already have delivered a newer session; keep it.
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

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    // Nothing cached for this user may be shown to the next one.
    queryClient.clear();
  }, []);

  const value = useMemo(
    () => ({ session, loading, signIn, signOut }),
    [session, loading, signIn, signOut]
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

/** The signed-in user's id, or null while signed out. Every insert needs it as `owner_id`. */
export function useUserId(): string | null {
  return useSession().session?.user.id ?? null;
}
