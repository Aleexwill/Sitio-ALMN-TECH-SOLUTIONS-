'use client';
import '../panel.css';
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode, type SyntheticEvent } from 'react';
import { KeyRound, MessageCircle, Pencil, Plus, RefreshCw, RotateCcw } from 'lucide-react';
import { useSession } from '@/components/portal/use-session';
import { Loading, PanelMessage, PanelShell } from '@/components/portal/panel-shell';
import { AdminBilling, BillingSummary } from '@/components/portal/billing';
import { AdminQuotes } from '@/components/portal/quotes';
import { AdminServices } from '@/components/portal/services';
import { AdminTests } from '@/components/portal/tests';
import { CURRENCIES, CURRENCY_LABEL } from '@/lib/billing';
import { ProjectDetail, StatusBadge } from '@/components/portal/project-detail';
import { ProgressBar } from '@/components/portal/schedule';
import { ProfileForm } from '@/components/portal/profile-form';
import {
  LEAD_STATUS_LABEL,
  PROJECT_STATUS_LABEL,
  ROLE_LABEL,
  EVENT_LABEL,
  createClientAccount,
  resetAccess,
  emailTest,
  getSettings,
  saveSetting,
  createProject,
  listNotifications,
  retryNotifications,
  formatDate,
  listLeads,
  listProfiles,
  listProjects,
  projectProgress,
  setProfileAccess,
  updateProfileData,
  changeEmail,
  updateLead,
  type Lead,
  type NewClientResult,
  type EmailStatus,
  type NotificationRow,
  type LeadStatus,
  type Profile,
  type SettingKey,
  type Project,
  type ProjectStatus,
  type Role,
} from '@/lib/db';
import { text } from '@/lib/form';
import { normalizePhone, whatsappUrl } from '@/lib/whatsapp';
import { usePublicServices } from '@/lib/services';

type Tab =
  | 'resumen'
  | 'solicitudes'
  | 'proyectos'
  | 'presupuestos'
  | 'servicios'
  | 'pruebas'
  | 'cobros'
  | 'usuarios'
  | 'notificaciones'
  | 'configuracion'
  | 'perfil';

interface Data {
  projects: Project[];
  leads: Lead[];
  profiles: Profile[];
}

export default function AdminPage() {
  const state = useSession();

  useEffect(() => {
    if (state.status === 'signed-out') window.location.replace('/acceso');
    if (state.status === 'ready' && state.profile.role === 'cliente') window.location.replace('/portal');
  }, [state]);

  if (state.status === 'no-access') {
    return (
      <PanelMessage title="Sin acceso">
        <p>
          Tu cuenta no tiene permisos para el panel. <a href="/acceso">Volver</a>
        </p>
      </PanelMessage>
    );
  }
  if (state.status !== 'ready' || state.profile.role === 'cliente') return <Loading />;
  return <AdminPanel me={state.profile} />;
}

function AdminPanel({ me }: { me: Profile }) {
  const [tab, setTab] = useState<Tab>('resumen');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [projects, leads, profiles] = await Promise.all([listProjects(), listLeads(), listProfiles()]);
      setData({ projects, leads, profiles });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar los datos.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'resumen', label: 'Resumen' },
    {
      id: 'solicitudes',
      label: 'Solicitudes',
      count: data?.leads.filter((l) => l.status === 'nuevo').length,
    },
    {
      id: 'proyectos',
      label: 'Proyectos',
      count: data?.projects.filter((p) => p.status === 'solicitado').length,
    },
    { id: 'pruebas', label: 'Pruebas' },
    ...(me.role === 'admin'
      ? [
          { id: 'presupuestos' as Tab, label: 'Presupuestos' },
          { id: 'cobros' as Tab, label: 'Cobros' },
          { id: 'servicios' as Tab, label: 'Servicios' },
          { id: 'usuarios' as Tab, label: 'Usuarios' },
          { id: 'notificaciones' as Tab, label: 'Notificaciones' },
          { id: 'configuracion' as Tab, label: 'Configuración' },
        ]
      : []),
    { id: 'perfil', label: 'Mi perfil' },
  ];

  return (
    <PanelShell profile={me} title="Panel de administración">
      <div className="panel-tabs-row">
        <nav className="panel-tabs" aria-label="Secciones del panel">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={tab === t.id ? 'is-active' : ''}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {Boolean(t.count) && <span className="count">{t.count}</span>}
            </button>
          ))}
        </nav>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>
          <RefreshCw size={15} /> Actualizar
        </button>
      </div>

      {error && (
        <p className="form-msg form-msg-error" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        !error && <p className="muted">Cargando datos…</p>
      ) : tab === 'resumen' ? (
        <Summary data={data} go={setTab} isAdmin={me.role === 'admin'} />
      ) : tab === 'solicitudes' ? (
        <Leads leads={data.leads} me={me} onChanged={load} />
      ) : tab === 'proyectos' ? (
        <Projects data={data} me={me} onChanged={load} />
      ) : tab === 'presupuestos' ? (
        <AdminQuotes projects={data.projects} me={me} />
      ) : tab === 'pruebas' ? (
        <AdminTests projects={data.projects} me={me} />
      ) : tab === 'servicios' ? (
        <AdminServices />
      ) : tab === 'cobros' ? (
        <AdminBilling projects={data.projects} me={me} />
      ) : tab === 'usuarios' ? (
        <Users profiles={data.profiles} me={me} onChanged={load} />
      ) : tab === 'configuracion' ? (
        <Settings me={me} />
      ) : tab === 'perfil' ? (
        <ProfileForm me={me} title="Mi perfil" />
      ) : (
        <Notifications />
      )}
    </PanelShell>
  );
}

// ---------- Resumen ----------
function Summary({ data, go, isAdmin }: { data: Data; go: (t: Tab) => void; isAdmin: boolean }) {
  const active = data.projects.filter((p) => !['entregado', 'cancelado'].includes(p.status)).length;
  const byRole = (r: Role) => data.profiles.filter((p) => p.role === r).length;
  const cards = [
    {
      label: 'Solicitudes nuevas',
      value: data.leads.filter((l) => l.status === 'nuevo').length,
      tab: 'solicitudes' as Tab,
    },
    { label: 'Proyectos activos', value: active, tab: 'proyectos' as Tab },
    { label: 'Clientes', value: byRole('cliente'), tab: 'usuarios' as Tab },
    {
      label: 'Equipo (admin + funcionarios)',
      value: byRole('admin') + byRole('funcionario'),
      tab: 'usuarios' as Tab,
    },
  ];
  return (
    <>
      <div className="stats">
        {cards.map((c) => (
          <button type="button" key={c.label} className="stat" onClick={() => go(c.tab)}>
            <span>{c.label}</span>
            <strong>{c.value}</strong>
          </button>
        ))}
      </div>
      {isAdmin && <BillingSummary onOpen={() => go('cobros')} />}
      <h3 className="panel-h">Proyectos por estado</h3>
      <div className="status-bars">
        {(Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[]).map((s) => {
          const n = data.projects.filter((p) => p.status === s).length;
          return (
            <div key={s} className="status-bar">
              <StatusBadge status={s} />
              <div className="bar">
                <i
                  style={{
                    width: `${data.projects.length ? (n / data.projects.length) * 100 : 0}%`,
                  }}
                />
              </div>
              <span>{n}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

// ---------- Solicitudes del formulario ----------
function Leads({ leads, me, onChanged }: { leads: Lead[]; me: Profile; onChanged: () => Promise<void> }) {
  const [filter, setFilter] = useState<LeadStatus | ''>('');
  const [error, setError] = useState('');
  const shown = filter ? leads.filter((l) => l.status === filter) : leads;

  async function change(id: string, status: LeadStatus) {
    setError('');
    try {
      await updateLead(id, status, me.id);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos actualizar la solicitud.');
    }
  }

  return (
    <section>
      <div className="toolbar">
        <h3 className="panel-h">Solicitudes del sitio</h3>
        <label className="field field-inline">
          <span>Estado</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value as LeadStatus | '')}>
            <option value="">Todos</option>
            {(Object.keys(LEAD_STATUS_LABEL) as LeadStatus[]).map((s) => (
              <option key={s} value={s}>
                {LEAD_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="form-msg form-msg-error">{error}</p>}
      {shown.length === 0 ? (
        <p className="empty">No hay solicitudes {filter && `con estado "${LEAD_STATUS_LABEL[filter]}"`}.</p>
      ) : (
        <ul className="cards">
          {shown.map((l) => (
            <li key={l.id} className="card">
              <div className="card-head">
                <div>
                  <strong>{l.name}</strong>
                  {l.company && <span className="muted"> · {l.company}</span>}
                  <a className="card-link" href={`mailto:${l.email}`}>
                    {l.email}
                  </a>
                </div>
                <time className="muted">{formatDate(l.created_at)}</time>
              </div>
              <p className="card-body">{l.message}</p>
              {l.whatsapp_phone && (
                <a
                  className="btn btn-wa btn-sm lead-wa"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={whatsappUrl(
                    l.whatsapp_phone,
                    `Hola ${l.name.split(' ')[0]}, te escribimos de ALMN Projects por tu consulta en nuestro sitio.`,
                  )}
                >
                  <MessageCircle size={16} /> Responder por WhatsApp
                </a>
              )}
              <label className="field field-inline">
                <span>Estado</span>
                <select value={l.status} onChange={(e) => void change(l.id, e.target.value as LeadStatus)}>
                  {(Object.keys(LEAD_STATUS_LABEL) as LeadStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {LEAD_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </label>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- Proyectos ----------
function Projects({ data, me, onChanged }: { data: Data; me: Profile; onChanged: () => Promise<void> }) {
  const services = usePublicServices();
  const [filter, setFilter] = useState<ProjectStatus | ''>('');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const staff = useMemo(() => data.profiles.filter((p) => p.role !== 'cliente' && p.active), [data.profiles]);
  const clients = useMemo(() => data.profiles.filter((p) => p.role === 'cliente' && p.active), [data.profiles]);
  const shown = filter ? data.projects.filter((p) => p.status === filter) : data.projects;

  async function create(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => text(f, k);
    setError('');
    try {
      await createProject({
        client_id: get('client_id'),
        title: get('title'),
        service: get('service'),
        description: get('description'),
      });
      setCreating(false);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos crear el proyecto.');
    }
  }

  return (
    <section>
      <div className="toolbar">
        <h3 className="panel-h">Proyectos</h3>
        <label className="field field-inline">
          <span>Estado</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value as ProjectStatus | '')}>
            <option value="">Todos</option>
            {(Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[]).map((s) => (
              <option key={s} value={s}>
                {PROJECT_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating((v) => !v)}>
          <Plus size={16} /> Nuevo proyecto
        </button>
      </div>

      {creating && (
        <form className="card form-grid" onSubmit={create}>
          <label className="field">
            <span>Cliente</span>
            <select name="client_id" required defaultValue="">
              <option value="" disabled>
                {clients.length ? 'Selecciona un cliente' : 'No hay clientes registrados'}
              </option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name || c.email} {c.company && `· ${c.company}`}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Servicio</span>
            <select name="service" key={services[0]?.id} defaultValue={services[0]?.title}>
              {services.map((s) => (
                <option key={s.id}>{s.title}</option>
              ))}
            </select>
          </label>
          <label className="field span-2">
            <span>Título</span>
            <input name="title" required minLength={3} maxLength={160} />
          </label>
          <label className="field span-2">
            <span>Descripción</span>
            <textarea name="description" rows={3} maxLength={4000} />
          </label>
          <div className="span-2 form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCreating(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              Crear proyecto
            </button>
          </div>
        </form>
      )}
      {error && <p className="form-msg form-msg-error">{error}</p>}

      {shown.length === 0 ? (
        <p className="empty">No hay proyectos {filter && `con estado "${PROJECT_STATUS_LABEL[filter]}"`}.</p>
      ) : (
        <ul className="cards">
          {shown.map((p) => (
            <li key={p.id} className={`card ${open === p.id ? 'is-open' : ''}`}>
              <button
                type="button"
                className="card-toggle"
                aria-expanded={open === p.id}
                onClick={() => setOpen(open === p.id ? null : p.id)}
              >
                <div>
                  <strong>{p.title}</strong>
                  <span className="muted">
                    {p.client?.full_name || p.client?.email}
                    {p.assignee && ` · Responsable: ${p.assignee.full_name || p.assignee.email}`}
                  </span>
                </div>
                <span className="card-progress">
                  <ProgressBar value={projectProgress(p)} />
                </span>
                <StatusBadge status={p.status} />
              </button>
              {open === p.id && <ProjectDetail project={p} me={me} staff={staff} onChanged={() => void onChanged()} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- Usuarios (solo admin) ----------
function Users({ profiles, me, onChanged }: { profiles: Profile[]; me: Profile; onChanged: () => Promise<void> }) {
  const [filter, setFilter] = useState<Role | ''>('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [resetting, setResetting] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [newAccess, setNewAccess] = useState<{ user: Profile; result: NewClientResult } | null>(null);

  async function saveData(p: Profile, e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const rawWa = text(f, 'whatsapp_phone');
    const whatsapp = normalizePhone(rawWa);
    const email = text(f, 'email').toLowerCase();
    const emailChanged = email !== p.email.toLowerCase();
    const sendAccess = f.get('send_access') === 'on';
    setError('');
    setNotice('');
    if (rawWa && !whatsapp) {
      setError('Revisa el WhatsApp: usa el formato internacional, por ejemplo +54 9 11 2233 4455.');
      return;
    }
    if (
      emailChanged &&
      !window.confirm(
        `¿Cambiar el email de ${p.full_name || p.email}?\n\n${p.email}  →  ${email}\n\nDesde ahora deberá ingresar con el email nuevo` +
          (sendAccess ? ' y una contraseña temporal que le enviaremos.' : ' y su contraseña de siempre.'),
      )
    ) {
      return;
    }
    try {
      await updateProfileData(p.id, {
        full_name: text(f, 'full_name'),
        company: text(f, 'company'),
        phone: text(f, 'phone'),
        whatsapp_phone: whatsapp,
      });
      if (emailChanged) {
        const result = await changeEmail(p.id, email, sendAccess);
        if (result.password) {
          setNewAccess({ user: { ...p, email, full_name: text(f, 'full_name'), whatsapp_phone: whatsapp }, result });
        } else {
          setNotice(
            p.id === me.id
              ? `Listo: desde ahora ingresas con ${email}.`
              : `Email actualizado: ${p.full_name || email} ahora ingresa con ${email} y su contraseña de siempre.`,
          );
        }
      }
      setEditing(null);
      await onChanged();
      // Si editaste tu propio nombre, el encabezado se actualiza al recargar.
      if (p.id === me.id && text(f, 'full_name') !== me.full_name) window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar los datos.');
    }
  }
  const shown = filter ? profiles.filter((p) => p.role === filter) : profiles;

  async function change(p: Profile, fields: Parameters<typeof setProfileAccess>[1]) {
    if (fields.active === false && !window.confirm(`¿Desactivar el acceso de ${p.full_name || p.email}?`)) return;
    setError('');
    try {
      await setProfileAccess(p.id, fields);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos actualizar el usuario.');
    }
  }

  return (
    <section>
      <div className="toolbar">
        <h3 className="panel-h">Usuarios y accesos</h3>
        <label className="field field-inline">
          <span>Rol</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value as Role | '')}>
            <option value="">Todos</option>
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <NewClientForm onCreated={onChanged} />
      <p className="muted small">
        Los clientes también pueden registrarse solos en <code>/acceso</code>. Desde aquí puedes cambiar el rol a
        funcionario o administrador, o desactivar un acceso.
      </p>
      {error && <p className="form-msg form-msg-error">{error}</p>}
      {notice && (
        <p className="form-msg form-msg-ok" role="status">
          {notice}
        </p>
      )}
      {newAccess && (
        <div className="email-changed" role="status">
          <p className="form-msg form-msg-ok">
            Email actualizado: {newAccess.user.full_name || newAccess.user.email} ahora ingresa con{' '}
            <strong>{newAccess.result.email}</strong>.
          </p>
          <AccessShare
            result={newAccess.result}
            name={newAccess.user.full_name || newAccess.user.email}
            whatsapp={newAccess.user.whatsapp_phone}
            reset
          >
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNewAccess(null)}>
              Cerrar
            </button>
          </AccessShare>
        </div>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Usuario</th>
              <th>Empresa</th>
              <th>Alta</th>
              <th>Rol</th>
              <th>Acceso</th>
              <th>
                <span className="sr-only">Editar</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const self = p.id === me.id;
              return (
                <Fragment key={p.id}>
                  <tr className={p.active ? '' : 'is-off'}>
                    <td>
                      <strong>{p.full_name || '—'}</strong>
                      <span className="muted">{p.email}</span>
                    </td>
                    <td>{p.company || '—'}</td>
                    <td>{formatDate(p.created_at)}</td>
                    <td>
                      <select
                        aria-label={`Rol de ${p.email}`}
                        value={p.role}
                        disabled={self}
                        onChange={(e) => void change(p, { role: e.target.value as Role })}
                      >
                        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={self}
                        onClick={() => void change(p, { active: !p.active })}
                      >
                        {p.active ? 'Desactivar' : 'Reactivar'}
                      </button>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="icon-btn icon-btn-edit"
                        aria-label={`Editar datos de ${p.full_name || p.email}`}
                        aria-expanded={editing === p.id}
                        onClick={() => setEditing(editing === p.id ? null : p.id)}
                      >
                        <Pencil size={15} />
                      </button>
                      {!self && (
                        <button
                          type="button"
                          className="icon-btn icon-btn-edit"
                          aria-label={`Enviar acceso a ${p.full_name || p.email}`}
                          title="Enviar acceso"
                          aria-expanded={resetting === p.id}
                          onClick={() => setResetting(resetting === p.id ? null : p.id)}
                        >
                          <KeyRound size={15} />
                        </button>
                      )}
                    </td>
                  </tr>
                  {resetting === p.id && (
                    <tr className="edit-row">
                      <td colSpan={6} aria-label={`Enviar acceso a ${p.full_name || p.email}`}>
                        <ResetAccess user={p} onClose={() => setResetting(null)} />
                      </td>
                    </tr>
                  )}
                  {editing === p.id && (
                    <tr className="edit-row">
                      <td colSpan={6} aria-label={`Editar datos de ${p.full_name || p.email}`}>
                        <form className="form-grid" onSubmit={(e) => void saveData(p, e)}>
                          <label className="field">
                            <span>Nombre</span>
                            <input name="full_name" defaultValue={p.full_name} maxLength={120} required minLength={2} />
                          </label>
                          <label className="field">
                            <span>Email (usuario de ingreso)</span>
                            <input
                              name="email"
                              type="email"
                              defaultValue={p.email}
                              maxLength={254}
                              required
                              autoComplete="off"
                              spellCheck={false}
                            />
                          </label>
                          {p.id !== me.id && (
                            <label className="check span-2">
                              <input type="checkbox" name="send_access" defaultChecked /> Si cambias el email, enviar un
                              acceso nuevo (contraseña temporal) al email nuevo
                            </label>
                          )}
                          <label className="field">
                            <span>Empresa</span>
                            <input name="company" defaultValue={p.company} maxLength={120} />
                          </label>
                          <label className="field">
                            <span>Teléfono</span>
                            <input name="phone" type="tel" defaultValue={p.phone} maxLength={40} />
                          </label>
                          <label className="field">
                            <span>WhatsApp</span>
                            <input
                              name="whatsapp_phone"
                              type="tel"
                              defaultValue={p.whatsapp_phone ? `+${p.whatsapp_phone}` : ''}
                              maxLength={20}
                              placeholder="+54 9 11 2233 4455"
                            />
                          </label>
                          <div className="span-2 form-actions">
                            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
                              Cancelar
                            </button>
                            <button type="submit" className="btn btn-primary btn-sm">
                              Guardar cambios
                            </button>
                          </div>
                        </form>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---------- Registro de notificaciones (solo admin) ----------
const NOTIF_STATUS_LABEL: Record<NotificationRow['status'], string> = {
  pendiente: 'Pendiente',
  enviando: 'Enviando',
  enviado: 'Enviado',
  error: 'Error',
};

function Notifications() {
  const [rows, setRows] = useState<NotificationRow[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await listNotifications());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar el registro.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function retry(ids?: string[]) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const n = await retryNotifications(ids);
      setNotice(n === 1 ? 'Reintentando 1 aviso…' : `Reintentando ${n} avisos…`);
      await load();
      // El envío tarda unos segundos: vuelve a leer el resultado.
      await new Promise((r) => setTimeout(r, 4000));
      await load();
      setNotice('Reintento terminado. Revisa el estado de cada aviso.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos reintentar.');
    } finally {
      setBusy(false);
    }
  }

  const failed = rows?.filter((n) => n.status === 'error').length ?? 0;

  return (
    <section>
      <div className="toolbar">
        <h3 className="panel-h">Notificaciones por email</h3>
        <div className="toolbar-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()} disabled={busy}>
            <RefreshCw size={15} /> Actualizar
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void retry()}
            disabled={busy || failed === 0}
          >
            <RotateCcw size={15} /> Reintentar fallidos{failed > 0 ? ` (${failed})` : ''}
          </button>
        </div>
      </div>
      <p className="muted small">
        Avisos automáticos enviados con Resend. Los que fallaron no se reenvían solos: corrige la causa (por ejemplo,
        verifica tu dominio y el remitente en Configuración) y usa Reintentar.
      </p>
      {notice && (
        <p className="form-msg form-msg-ok" role="status">
          {notice}
        </p>
      )}
      {error && <p className="form-msg form-msg-error">{error}</p>}
      {rows === null ? (
        !error && <p className="muted">Cargando…</p>
      ) : rows.length === 0 ? (
        <p className="empty">Todavía no hay notificaciones.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Evento</th>
                <th>Destinatario</th>
                <th>Fecha</th>
                <th>Estado</th>
                <th>
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((n) => (
                <tr key={n.id}>
                  <td>{EVENT_LABEL[n.event] ?? n.event}</td>
                  <td>
                    <strong>{n.recipient?.full_name || '—'}</strong>
                    <span className="muted">{n.recipient?.email}</span>
                  </td>
                  <td>{formatDate(n.created_at)}</td>
                  <td>
                    <span className={`notif-status-${n.status}`}>{NOTIF_STATUS_LABEL[n.status]}</span>
                    {n.last_error && <small className="muted notif-error"> · {emailErrorText(n.last_error)}</small>}
                  </td>
                  <td>
                    {n.status === 'error' && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={busy}
                        onClick={() => void retry([n.id])}
                      >
                        Reintentar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---------- Alta de clientes (solo admin) ----------
function NewClientForm({ onCreated }: { onCreated: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<(NewClientResult & { name: string; whatsapp: string }) | null>(null);

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const rawWa = text(f, 'whatsapp_phone');
    const whatsapp = normalizePhone(rawWa);
    setError('');
    if (rawWa && !whatsapp) {
      setError('Revisa el WhatsApp: usa el formato internacional, por ejemplo +54 9 11 2233 4455.');
      return;
    }
    setBusy(true);
    try {
      const name = text(f, 'full_name');
      const res = await createClientAccount({
        email: text(f, 'email'),
        full_name: name,
        company: text(f, 'company'),
        phone: text(f, 'phone'),
        whatsapp_phone: whatsapp,
      });
      setDone({ ...res, name, whatsapp });
      await onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos crear el cliente.');
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="toolbar">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
          <Plus size={16} /> Nuevo cliente
        </button>
      </div>
    );
  }

  return (
    <div className="card new-client">
      {done ? (
        <AccessShare result={done} name={done.name} whatsapp={done.whatsapp}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setDone(null)}>
            Crear otro
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setDone(null);
              setOpen(false);
            }}
          >
            Cerrar
          </button>
        </AccessShare>
      ) : (
        <form className="form-grid" onSubmit={submit}>
          <h4 className="detail-h span-2">Nuevo cliente</h4>
          <label className="field">
            <span>Nombre completo</span>
            <input name="full_name" required minLength={2} maxLength={120} autoComplete="off" />
          </label>
          <label className="field">
            <span>Email</span>
            <input name="email" type="email" required maxLength={254} autoComplete="off" />
          </label>
          <label className="field">
            <span>Empresa (opcional)</span>
            <input name="company" maxLength={120} autoComplete="off" />
          </label>
          <label className="field">
            <span>Teléfono (opcional)</span>
            <input name="phone" type="tel" maxLength={40} autoComplete="off" />
          </label>
          <label className="field">
            <span>WhatsApp (opcional)</span>
            <input
              name="whatsapp_phone"
              type="tel"
              maxLength={20}
              placeholder="+54 9 11 2233 4455"
              autoComplete="off"
            />
          </label>
          <div className="span-2 form-actions">
            {error && <span className="form-msg form-msg-error">{error}</span>}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? 'Creando…' : 'Crear cliente'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// ---------- Configuración del envío de correos (solo admin) ----------
function Settings({ me }: { me: Profile }) {
  const [values, setValues] = useState<{ site_url: string; notify_from: string } | null>(null);
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [test, setTest] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [s, st] = await Promise.all([getSettings(), emailTest()]);
      setValues({ site_url: s.site_url ?? '', notify_from: s.notify_from ?? '' });
      setStatus(st);
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'No pudimos cargar la configuración.' });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function save(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const site = text(f, 'site_url').replace(/\/+$/, '');
    const from = text(f, 'notify_from');
    setMsg(null);
    if (site && !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(site)) {
      setMsg({
        kind: 'error',
        text: 'La URL del sitio debe empezar con https:// y no llevar rutas, por ejemplo https://almnprojects.vercel.app',
      });
      return;
    }
    if (from && !/^([^<>]{1,80} <)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(from)) {
      setMsg({
        kind: 'error',
        text: 'El remitente debe ser un email o "Nombre <email>", por ejemplo ALMN Projects <avisos@tudominio.com>',
      });
      return;
    }
    try {
      await saveSetting('site_url', site.toLowerCase());
      await saveSetting('notify_from', from);
      setMsg({ kind: 'ok', text: 'Configuración guardada.' });
      await refresh();
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof Error ? err.message : 'No pudimos guardar la configuración.' });
    }
  }

  async function sendTest(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const to = text(new FormData(e.currentTarget), 'to');
    setSending(true);
    setTest(null);
    try {
      const r = await emailTest(to);
      setStatus(r);
      setTest(
        r.sent
          ? { kind: 'ok', text: `Correo de prueba enviado a ${to}. Revisa la bandeja de entrada (y la de spam).` }
          : { kind: 'error', text: r.error ?? 'No se pudo enviar.' },
      );
    } catch (err) {
      setTest({ kind: 'error', text: err instanceof Error ? err.message : 'No se pudo enviar.' });
    } finally {
      setSending(false);
    }
  }

  const testSender = status?.from.includes('resend.dev');

  return (
    <section className="settings">
      <CompanySettings />

      <h3 className="panel-h">Envío de correos</h3>

      <div className="card settings-status">
        <dl>
          <dt>Clave de Resend</dt>
          <dd>
            {status === null ? (
              '…'
            ) : status.resend_configured ? (
              <span className="notif-status-enviado">Configurada</span>
            ) : (
              <span className="notif-status-error">
                Falta: cárgala en Supabase → Edge Functions → Secrets como RESEND_API_KEY
              </span>
            )}
          </dd>
          <dt>Remitente en uso</dt>
          <dd>
            {status ? (
              <>
                <code>{status.from}</code> <span className="muted small">({status.from_source})</span>
              </>
            ) : (
              '…'
            )}
          </dd>
          <dt>URL del sitio</dt>
          <dd>{status ? status.site_url || <span className="notif-status-error">Sin configurar</span> : '…'}</dd>
        </dl>
        {testSender && (
          <p className="muted small">
            Estás usando el remitente de prueba de Resend: solo entrega a la dirección de tu cuenta de Resend. Para
            escribirles a tus clientes, verifica tu dominio en Resend y pon aquí un remitente de ese dominio.
          </p>
        )}
      </div>

      {values && (
        <form className="card form-grid" onSubmit={save}>
          <label className="field span-2">
            <span>URL del sitio (para los enlaces de los correos)</span>
            <input name="site_url" defaultValue={values.site_url} placeholder="https://almnprojects.vercel.app" />
          </label>
          <label className="field span-2">
            <span>Remitente</span>
            <input
              name="notify_from"
              defaultValue={values.notify_from}
              placeholder="ALMN Projects <notificaciones@tudominio.com>"
            />
            <small>Vacío usa el remitente de prueba de Resend. El dominio debe estar verificado en Resend.</small>
          </label>
          <div className="span-2 form-actions">
            {msg && <span className={`form-msg form-msg-${msg.kind}`}>{msg.text}</span>}
            <button type="submit" className="btn btn-primary btn-sm">
              Guardar configuración
            </button>
          </div>
        </form>
      )}

      <h3 className="panel-h">Probar el envío</h3>
      <form className="card form-grid" onSubmit={sendTest}>
        <label className="field span-2">
          <span>Enviar un correo de prueba a</span>
          <input name="to" type="email" required defaultValue={me.email} />
        </label>
        <div className="span-2 form-actions">
          {test && (
            <span className={`form-msg form-msg-${test.kind}`} role="status">
              {test.text}
            </span>
          )}
          <button type="submit" className="btn btn-primary btn-sm" disabled={sending || !status?.resend_configured}>
            {sending ? 'Enviando…' : 'Enviar correo de prueba'}
          </button>
        </div>
      </form>
    </section>
  );
}

const COMPANY_FIELDS: {
  key: SettingKey;
  label: string;
  placeholder: string;
  type?: string;
  check?: (v: string) => boolean;
  error?: string;
}[] = [
  { key: 'company_name', label: 'Nombre o razón social', placeholder: 'ALMN Projects' },
  { key: 'company_tax_id', label: 'CUIT / RUC / identificación fiscal', placeholder: 'CUIT 20-12345678-9' },
  {
    key: 'company_email',
    label: 'Email de contacto',
    placeholder: 'contacto@tudominio.com',
    type: 'email',
    check: (v) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v),
    error: 'Revisa el email de contacto.',
  },
  {
    key: 'company_phone',
    label: 'Teléfono / WhatsApp',
    placeholder: '+54 9 11 2233 4455',
    type: 'tel',
    check: (v) => /^\+?[0-9 ()-]{6,24}$/.test(v),
    error: 'Revisa el teléfono: solo números, espacios, guiones y paréntesis, con + al inicio si quieres.',
  },
  {
    key: 'company_web',
    label: 'Sitio web',
    placeholder: 'https://almnprojects.vercel.app',
    type: 'url',
    check: (v) => /^https?:\/\/\S{3,200}$/.test(v),
    error: 'El sitio web debe empezar con https://',
  },
  { key: 'company_address', label: 'Dirección', placeholder: 'Ciudad, provincia, país' },
];

/** Datos de la empresa: van en el encabezado y el pie de los PDF (cronograma, presupuestos) y en los emails. */
function CompanySettings() {
  const [values, setValues] = useState<Partial<Record<SettingKey, string>> | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getSettings()
      .then(setValues)
      .catch((e) => setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'No pudimos cargar los datos.' }));
  }, []);

  async function save(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setMsg(null);
    const next: Partial<Record<SettingKey, string>> = {};
    for (const field of COMPANY_FIELDS) {
      const v = text(f, field.key);
      if (v && field.check && !field.check(v)) {
        setMsg({ kind: 'error', text: field.error ?? 'Revisa los datos.' });
        return;
      }
      next[field.key] = v;
    }
    setSaving(true);
    try {
      for (const field of COMPANY_FIELDS) await saveSetting(field.key, next[field.key] ?? '');
      next.default_currency = text(f, 'default_currency') || 'USD';
      await saveSetting('default_currency', next.default_currency);
      setValues(next);
      setMsg({ kind: 'ok', text: 'Datos guardados. Ya aparecen en los PDF y en el pie de los emails.' });
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof Error ? err.message : 'No pudimos guardar los datos.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <h3 className="panel-h">Datos de la empresa</h3>
      <p className="muted small">
        Aparecen junto al logo en los PDF de cronogramas y presupuestos, y en el pie de los emails.
      </p>
      {values && (
        <form className="card form-grid" onSubmit={save}>
          {COMPANY_FIELDS.map((field) => (
            <label key={field.key} className="field">
              <span>{field.label}</span>
              <input
                name={field.key}
                type={field.type ?? 'text'}
                defaultValue={values[field.key] ?? ''}
                placeholder={field.placeholder}
                maxLength={200}
              />
            </label>
          ))}
          <label className="field">
            <span>Moneda predeterminada</span>
            <select name="default_currency" defaultValue={values.default_currency || 'USD'}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {CURRENCY_LABEL[c] ?? c}
                </option>
              ))}
            </select>
            <small className="muted">Para los presupuestos y cobros nuevos. En cada uno se puede cambiar.</small>
          </label>
          <div className="span-2 form-actions">
            {msg && (
              <span className={`form-msg form-msg-${msg.kind}`} role="status">
                {msg.text}
              </span>
            )}
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
              {saving ? 'Guardando…' : 'Guardar datos'}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

/** Traduce los rechazos habituales de Resend a un mensaje corto. */
function emailErrorText(err: string) {
  if (/testing emails to your own email/i.test(err)) {
    return 'con el remitente de prueba, Resend solo entrega a tu propia dirección. Verifica tu dominio en Resend y configura el remitente en Configuración.';
  }
  if (/domain is not verified/i.test(err)) return 'el dominio del remitente no está verificado en Resend.';
  return `${err}.`;
}

// ---------- Compartir un acceso (alta o nuevo acceso) ----------
function AccessShare({
  result,
  name,
  whatsapp,
  reset = false,
  children,
}: {
  result: NewClientResult;
  name: string;
  whatsapp: string;
  reset?: boolean;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const first = name.split(' ')[0];
  const accessText = result.password
    ? `Hola ${first}, ${reset ? 'te enviamos un nuevo acceso' : 'te creamos el acceso'} al portal de ALMN Projects: ${window.location.origin}/acceso\nEmail: ${result.email}\nContraseña temporal: ${result.password}\nAl ingresar te pediremos elegir una nueva.`
    : `Hola ${first}, te dimos acceso al portal de ALMN Projects: ${window.location.origin}/acceso\nIngresa con tu email ${result.email} y tu contraseña habitual.`;
  const head = reset
    ? 'Nuevo acceso generado. La contraseña anterior ya no funciona.'
    : result.existing
      ? 'Le dimos acceso al portal a una cuenta existente.'
      : 'Cliente creado.';
  const mail = result.emailed
    ? 'Se lo enviamos por email.'
    : result.email_error
      ? `No se pudo enviar por email: ${emailErrorText(result.email_error)} Compártelo por otro medio.`
      : '';

  return (
    <div className="new-client-done">
      <p className={`form-msg ${result.email_error ? 'form-msg-error' : 'form-msg-ok'}`}>
        {head} {mail}
      </p>
      {result.password && (
        <p>
          Contraseña temporal: <code className="temp-pass">{result.password}</code>
          <br />
          <small className="muted">Solo se muestra ahora. Deberá cambiarla en su primer ingreso.</small>
        </p>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => void navigator.clipboard.writeText(accessText).then(() => setCopied(true))}
        >
          {copied ? 'Copiado' : 'Copiar acceso'}
        </button>
        {whatsapp && (
          <a
            className="btn btn-wa btn-sm"
            href={whatsappUrl(whatsapp, accessText)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle size={16} /> Enviar por WhatsApp
          </a>
        )}
        {children}
      </div>
    </div>
  );
}

// ---------- Nuevo acceso para un usuario existente ----------
function ResetAccess({ user, onClose }: { user: Profile; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<NewClientResult | null>(null);

  async function generate(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const sendEmail = new FormData(e.currentTarget).get('send_email') === 'on';
    setBusy(true);
    setError('');
    try {
      setResult(await resetAccess(user.id, sendEmail));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos generar el acceso.');
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <AccessShare result={result} name={user.full_name || user.email} whatsapp={user.whatsapp_phone} reset>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Cerrar
        </button>
      </AccessShare>
    );
  }

  return (
    <form className="reset-access" onSubmit={generate}>
      <p>
        Se generará una <strong>contraseña temporal nueva</strong> para {user.full_name || user.email} y la actual
        dejará de funcionar. Al ingresar deberá elegir una propia.
      </p>
      <label className="check">
        <input type="checkbox" name="send_email" defaultChecked /> Enviarlo también por email a {user.email}
      </label>
      <div className="form-actions">
        {error && <span className="form-msg form-msg-error">{error}</span>}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? 'Generando…' : 'Generar acceso'}
        </button>
      </div>
    </form>
  );
}
