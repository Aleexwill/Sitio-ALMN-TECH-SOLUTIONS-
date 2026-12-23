'use client';
import type { ReactNode } from 'react';
import { LogOut } from 'lucide-react';
import { ROLE_LABEL, type Profile } from '@/lib/db';
import { signOut } from './use-session';
import { InstallApp, useServiceWorker } from './install-app';

export function PanelShell({ profile, title, children }: { profile: Profile; title: string; children: ReactNode }) {
  useServiceWorker();
  return (
    <div className="panel">
      <header className="panel-header">
        <a href="/" className="panel-logo" aria-label="Ir al sitio ALMN Projects">
          <img src="/almn-projects-logo.png" alt="" width="397" height="143" />
        </a>
        <span className="panel-title">{title}</span>
        <div className="panel-user">
          <span>
            {profile.full_name || profile.email}
            <small className={`role-badge role-${profile.role}`}>{ROLE_LABEL[profile.role]}</small>
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void signOut()}>
            <LogOut size={16} /> Cerrar sesión
          </button>
        </div>
      </header>
      <main className="panel-main">
        {profile.role === 'cliente' && <InstallApp />}
        {children}
      </main>
    </div>
  );
}

export function PanelMessage({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="panel-center">
      <div className="panel-card">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function Loading() {
  return (
    <div className="panel-center" aria-busy="true">
      <span className="panel-spinner" aria-label="Cargando" />
    </div>
  );
}
