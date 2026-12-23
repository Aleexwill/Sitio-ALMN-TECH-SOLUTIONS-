'use client';
import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getMyProfile, type Profile } from '@/lib/db';
import { supabase } from '@/lib/supabase';

export type SessionState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'no-access'; session: Session } // cuenta sin perfil web o desactivada
  | { status: 'ready'; session: Session; profile: Profile };

/** Sesión actual + perfil web (rol). Se actualiza al iniciar o cerrar sesión. */
export function useSession(): SessionState {
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  useEffect(() => {
    let alive = true;
    const load = async (session: Session | null) => {
      if (!session) return alive && setState({ status: 'signed-out' });
      try {
        const profile = await getMyProfile(session.user.id);
        if (!alive) return;
        setState(profile?.active ? { status: 'ready', session, profile } : { status: 'no-access', session });
      } catch {
        if (alive) setState({ status: 'no-access', session });
      }
    };
    void supabase().auth.getSession().then(({ data }) => load(data.session));
    const { data } = supabase().auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') void load(session);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return state;
}

export async function signOut() {
  await supabase().auth.signOut();
  window.location.href = '/acceso';
}

export function homeFor(role: Profile['role']) {
  return role === 'cliente' ? '/portal' : '/admin';
}
