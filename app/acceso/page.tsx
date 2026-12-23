'use client';
import '../panel.css';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { homeFor, mustChangePassword, signOut, useSession } from '@/components/portal/use-session';
import { Loading, PanelMessage } from '@/components/portal/panel-shell';
import { text } from '@/lib/form';
import { supabase } from '@/lib/supabase';

type Mode = 'login' | 'registro' | 'recuperar' | 'nueva-clave';

function field(form: HTMLFormElement, name: string) {
  return text(new FormData(form), name);
}

export default function AccesoPage() {
  const state = useSession();
  const [chosenMode, setMode] = useState<Mode>('login');
  const forced = state.status === 'ready' && mustChangePassword(state.session);
  const mode: Mode = forced ? 'nueva-clave' : chosenMode;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Enlace de recuperación de contraseña: Supabase emite PASSWORD_RECOVERY.
  useEffect(() => {
    const { data } = supabase().auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') setMode('nueva-clave');
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // Sesión válida → al panel que corresponde por rol.
  useEffect(() => {
    if (state.status !== 'ready' || mode === 'nueva-clave') return;
    // Vuelve a la página que pidió el login (solo rutas internas).
    const next = new URLSearchParams(window.location.search).get('next') ?? '';
    const safe = next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\');
    window.location.replace(safe ? next : homeFor(state.profile.role));
  }, [state, mode]);

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const auth = supabase().auth;
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'login') {
        const { error } = await auth.signInWithPassword({ email: field(form, 'email'), password: field(form, 'password') });
        if (error) throw new Error('Email o contraseña incorrectos.');
      } else if (mode === 'registro') {
        const { data, error } = await auth.signUp({
          email: field(form, 'email'),
          password: field(form, 'password'),
          options: {
            emailRedirectTo: `${window.location.origin}/acceso`,
            data: { app: 'almn-web', full_name: field(form, 'full_name'), company: field(form, 'company') },
          },
        });
        if (error) throw new Error(error.message);
        if (!data.session) setMsg({ kind: 'ok', text: 'Cuenta creada. Revisa tu email para confirmarla y luego ingresa.' });
      } else if (mode === 'recuperar') {
        const { error } = await auth.resetPasswordForEmail(field(form, 'email'), {
          redirectTo: `${window.location.origin}/acceso`,
        });
        if (error) throw new Error(error.message);
        setMsg({ kind: 'ok', text: 'Si el email está registrado, te enviamos un enlace para crear una nueva contraseña.' });
      } else {
        const { error } = await auth.updateUser({ password: field(form, 'password'), data: { must_change_password: false } });
        if (error) {
          throw new Error(
            /different from the old/i.test(error.message)
              ? 'La nueva contraseña debe ser distinta de la temporal.'
              : error.message,
          );
        }
        setMode('login');
        setMsg({ kind: 'ok', text: 'Contraseña actualizada.' });
      }
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof Error ? err.message : 'No pudimos completar la operación. Intenta de nuevo.' });
    } finally {
      setBusy(false);
    }
  }

  if (state.status === 'loading' || (state.status === 'ready' && mode !== 'nueva-clave')) return <Loading />;

  if (state.status === 'no-access' && mode !== 'nueva-clave') {
    return (
      <PanelMessage title="Cuenta sin acceso">
        <p>
          La cuenta <strong>{state.session.user.email}</strong> no tiene acceso al portal de ALMN Projects o fue
          desactivada. Si crees que es un error, contáctanos.
        </p>
        <button type="button" className="btn btn-ghost" onClick={() => void signOut()}>
          Usar otra cuenta
        </button>
      </PanelMessage>
    );
  }

  const titles: Record<Mode, string> = {
    login: 'Ingresar',
    registro: 'Crear cuenta de cliente',
    recuperar: 'Recuperar contraseña',
    'nueva-clave': 'Nueva contraseña',
  };

  return (
    <div className="panel-center">
      <form className="panel-card auth-card" onSubmit={submit}>
        <a href="/" className="panel-logo" aria-label="Volver al sitio">
          <img src="/almn-projects-logo.png" alt="" width="397" height="143" />
        </a>
        <p className="eyebrow-sm">PORTAL ALMN</p>
        <h1>{titles[mode]}</h1>
        {forced && <p className="muted small">Ingresaste con una contraseña temporal. Elige una nueva para continuar.</p>}

        {mode === 'registro' && (
          <>
            <label className="field">
              <span>Nombre completo</span>
              <input name="full_name" required autoComplete="name" maxLength={120} />
            </label>
            <label className="field">
              <span>Empresa (opcional)</span>
              <input name="company" autoComplete="organization" maxLength={120} />
            </label>
          </>
        )}
        {mode !== 'nueva-clave' && (
          <label className="field">
            <span>Email</span>
            <input name="email" type="email" required autoComplete="email" />
          </label>
        )}
        {mode !== 'recuperar' && (
          <label className="field">
            <span>Contraseña</span>
            <input
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
            {mode !== 'login' && <small>Mínimo 8 caracteres.</small>}
          </label>
        )}

        {msg && (
          <p className={`form-msg form-msg-${msg.kind}`} role={msg.kind === 'error' ? 'alert' : 'status'}>
            {msg.text}
          </p>
        )}

        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Procesando…' : titles[mode]}
        </button>

        <div className="auth-links">
          {mode === 'login' ? (
            <>
              <button type="button" onClick={() => setMode('registro')}>
                Crear cuenta de cliente
              </button>
              <button type="button" onClick={() => setMode('recuperar')}>
                Olvidé mi contraseña
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setMode('login')}>
              Ya tengo cuenta, ingresar
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
