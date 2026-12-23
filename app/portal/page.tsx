'use client';
import '../panel.css';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { Plus } from 'lucide-react';
import { homeFor, useSession } from '@/components/portal/use-session';
import { Loading, PanelMessage, PanelShell } from '@/components/portal/panel-shell';
import { ProjectDetail, StatusBadge } from '@/components/portal/project-detail';
import { createProject, listProjects, updateMyProfile, type Profile, type Project } from '@/lib/db';
import { text } from '@/lib/form';
import { solutions } from '@/lib/site';

export default function PortalPage() {
  const state = useSession();

  useEffect(() => {
    if (state.status === 'signed-out') window.location.replace('/acceso');
    if (state.status === 'ready' && state.profile.role !== 'cliente') window.location.replace(homeFor(state.profile.role));
  }, [state]);

  if (state.status === 'no-access') {
    return (
      <PanelMessage title="Sin acceso">
        <p>Tu cuenta no tiene acceso al portal. <a href="/acceso">Volver</a></p>
      </PanelMessage>
    );
  }
  if (state.status !== 'ready' || state.profile.role !== 'cliente') return <Loading />;
  return <ClientPortal me={state.profile} />;
}

function ClientPortal({ me }: { me: Profile }) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      setProjects(await listProjects({ clientId: me.id }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar tus proyectos.');
    }
  }, [me.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function request(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => text(f, k);
    setError('');
    try {
      await createProject({ client_id: me.id, title: get('title'), service: get('service'), description: get('description') });
      setRequesting(false);
      setNotice('Solicitud enviada. El equipo la revisará y verás las novedades aquí.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos enviar la solicitud.');
    }
  }

  return (
    <PanelShell profile={me} title="Mi portal">
      <div className="toolbar">
        <h3 className="panel-h">Mis proyectos</h3>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setRequesting((v) => !v)}>
          <Plus size={16} /> Solicitar proyecto
        </button>
      </div>

      {requesting && (
        <form className="card form-grid" onSubmit={request}>
          <label className="field span-2">
            <span>¿Qué necesitas?</span>
            <input name="title" required minLength={3} maxLength={160} placeholder="Ej.: Sistema de turnos online" />
          </label>
          <label className="field span-2">
            <span>Tipo de solución</span>
            <select name="service" defaultValue={solutions[0].title}>
              {solutions.map((s) => (
                <option key={s.id}>{s.title}</option>
              ))}
            </select>
          </label>
          <label className="field span-2">
            <span>Cuéntanos más</span>
            <textarea name="description" rows={4} maxLength={4000} />
          </label>
          <div className="span-2 form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRequesting(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              Enviar solicitud
            </button>
          </div>
        </form>
      )}
      {notice && (
        <p className="form-msg form-msg-ok" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="form-msg form-msg-error" role="alert">
          {error}
        </p>
      )}

      {projects === null ? (
        !error && <p className="muted">Cargando…</p>
      ) : projects.length === 0 ? (
        <div className="empty">
          <p>Todavía no tienes proyectos.</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setRequesting(true)}>
            <Plus size={16} /> Solicitar mi primer proyecto
          </button>
        </div>
      ) : (
        <ul className="cards">
          {projects.map((p) => (
            <li key={p.id} className={`card ${open === p.id ? 'is-open' : ''}`}>
              <button
                type="button"
                className="card-toggle"
                aria-expanded={open === p.id}
                onClick={() => setOpen(open === p.id ? null : p.id)}
              >
                <div>
                  <strong>{p.title}</strong>
                  <span className="muted">{p.service}</span>
                </div>
                <StatusBadge status={p.status} />
              </button>
              {open === p.id && <ProjectDetail project={p} me={me} onChanged={() => void load()} />}
            </li>
          ))}
        </ul>
      )}

      <ProfileForm me={me} />
    </PanelShell>
  );
}

function ProfileForm({ me }: { me: Profile }) {
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function save(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => text(f, k);
    try {
      await updateMyProfile(me.id, { full_name: get('full_name'), company: get('company'), phone: get('phone') });
      setMsg({ kind: 'ok', text: 'Datos guardados.' });
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof Error ? err.message : 'No pudimos guardar tus datos.' });
    }
  }

  return (
    <section className="profile-section">
      <h3 className="panel-h">Mis datos</h3>
      <form className="card form-grid" onSubmit={save}>
        <label className="field">
          <span>Nombre</span>
          <input name="full_name" defaultValue={me.full_name} maxLength={120} autoComplete="name" />
        </label>
        <label className="field">
          <span>Email</span>
          <input value={me.email} readOnly disabled />
        </label>
        <label className="field">
          <span>Empresa</span>
          <input name="company" defaultValue={me.company} maxLength={120} autoComplete="organization" />
        </label>
        <label className="field">
          <span>Teléfono</span>
          <input name="phone" defaultValue={me.phone} maxLength={40} autoComplete="tel" />
        </label>
        <div className="span-2 form-actions">
          {msg && <span className={`form-msg form-msg-${msg.kind}`}>{msg.text}</span>}
          <button type="submit" className="btn btn-primary btn-sm">
            Guardar datos
          </button>
        </div>
      </form>
    </section>
  );
}
