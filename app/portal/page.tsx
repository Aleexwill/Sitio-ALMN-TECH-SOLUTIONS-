'use client';
import '../panel.css';
import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Plus } from 'lucide-react';
import { homeFor, useSession } from '@/components/portal/use-session';
import { Loading, PanelMessage, PanelShell } from '@/components/portal/panel-shell';
import { ProjectDetail, StatusBadge } from '@/components/portal/project-detail';
import {
  createProject,
  formatDate,
  formatDay,
  listProjects,
  listSchedule,
  projectProgress,
  updateMyProfile,
  type Profile,
  type Project,
  type ScheduleItem,
} from '@/lib/db';
import { ProgressBar, StageBadge, Timeline } from '@/components/portal/schedule';
import { text } from '@/lib/form';
import { normalizePhone } from '@/lib/whatsapp';
import { solutions } from '@/lib/site';

export default function PortalPage() {
  const state = useSession();

  useEffect(() => {
    if (state.status === 'signed-out') {
      const next = window.location.pathname + window.location.search;
      window.location.replace(`/acceso?next=${encodeURIComponent(next)}`);
    }
    if (state.status === 'ready' && state.profile.role !== 'cliente')
      window.location.replace(homeFor(state.profile.role));
  }, [state]);

  if (state.status === 'no-access') {
    return (
      <PanelMessage title="Sin acceso">
        <p>
          Tu cuenta no tiene acceso al portal. <a href="/acceso">Volver</a>
        </p>
      </PanelMessage>
    );
  }
  if (state.status !== 'ready' || state.profile.role !== 'cliente') return <Loading />;
  return <ClientPortal me={state.profile} />;
}

type View = 'resumen' | 'tablero' | 'proyectos' | 'cronograma' | 'datos';
const VIEWS: { id: View; label: string }[] = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'tablero', label: 'Tablero' },
  { id: 'proyectos', label: 'Proyectos' },
  { id: 'cronograma', label: 'Cronograma' },
  { id: 'datos', label: 'Mis datos' },
];
const ACTIVE = (p: Project) => !['entregado', 'cancelado'].includes(p.status);

function ClientPortal({ me }: { me: Profile }) {
  const params = new URLSearchParams(window.location.search);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [schedule, setSchedule] = useState<ScheduleItem[]>([]);
  // Enlace directo desde un email o WhatsApp: /portal?proyecto=<id>&vista=cronograma
  const [open, setOpen] = useState<string | null>(() => params.get('proyecto'));
  const [view, setView] = useState<View>(() => {
    const v = params.get('vista') as View | null;
    if (v && VIEWS.some((x) => x.id === v)) return v;
    return params.get('proyecto') ? 'proyectos' : 'resumen';
  });
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const list = await listProjects({ clientId: me.id });
      const items = await listSchedule(list.filter((p) => p.schedule_shared).map((p) => p.id));
      setSchedule(items);
      setProjects(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar tus proyectos.');
    }
  }, [me.id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Lleva la vista al proyecto del enlace directo una sola vez, al cargar la lista.
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || projects === null || open === null) return;
    scrolled.current = true;
    document
      .getElementById(`${view === 'cronograma' ? 'crono' : 'proyecto'}-${open}`)
      ?.scrollIntoView({ block: 'start' });
  }, [projects, open, view]);

  function goTo(projectId: string) {
    setOpen(projectId);
    setView('proyectos');
    scrolled.current = false;
  }

  return (
    <PanelShell profile={me} title="Mi portal">
      <nav className="panel-tabs" aria-label="Secciones del portal">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            className={view === v.id ? 'is-active' : ''}
            aria-current={view === v.id ? 'page' : undefined}
            onClick={() => setView(v.id)}
          >
            {v.label}
          </button>
        ))}
      </nav>
      {error && (
        <p className="form-msg form-msg-error" role="alert">
          {error}
        </p>
      )}
      {view === 'datos' ? (
        <ProfileForm me={me} />
      ) : projects === null ? (
        !error && <p className="muted">Cargando…</p>
      ) : view === 'resumen' ? (
        <ClientSummary projects={projects} schedule={schedule} go={goTo} setView={setView} />
      ) : view === 'tablero' ? (
        <ClientBoard projects={projects} schedule={schedule} go={goTo} />
      ) : view === 'cronograma' ? (
        <ClientSchedule projects={projects} schedule={schedule} />
      ) : (
        <ClientProjects me={me} projects={projects} open={open} setOpen={setOpen} reload={load} />
      )}
    </PanelShell>
  );
}

// ---------- Resumen ----------
function ClientSummary({
  projects,
  schedule,
  go,
  setView,
}: {
  projects: Project[];
  schedule: ScheduleItem[];
  go: (id: string) => void;
  setView: (v: View) => void;
}) {
  const active = projects.filter(ACTIVE);
  const avg = active.length ? active.reduce((n, p) => n + projectProgress(p), 0) / active.length : 0;
  const upcoming = schedule.filter((i) => i.status !== 'completada').slice(0, 5);
  const title = (id: string) => projects.find((p) => p.id === id)?.title ?? '';
  const cards = [
    { label: 'Proyectos en curso', value: String(active.length), view: 'tablero' as View },
    {
      label: 'Entregados',
      value: String(projects.filter((p) => p.status === 'entregado').length),
      view: 'proyectos' as View,
    },
    { label: 'Avance promedio', value: `${Math.round(avg)}%`, view: 'tablero' as View },
    {
      label: 'Etapas pendientes',
      value: String(schedule.filter((i) => i.status !== 'completada').length),
      view: 'cronograma' as View,
    },
  ];

  if (projects.length === 0) return <EmptyProjects onRequest={() => setView('proyectos')} />;

  return (
    <>
      <div className="stats">
        {cards.map((c) => (
          <button type="button" key={c.label} className="stat" onClick={() => setView(c.view)}>
            <span>{c.label}</span>
            <strong>{c.value}</strong>
          </button>
        ))}
      </div>
      <div className="summary-grid">
        <section>
          <h3 className="panel-h">Próximas etapas</h3>
          {upcoming.length === 0 ? (
            <p className="muted">No hay etapas pendientes en los cronogramas compartidos.</p>
          ) : (
            <ul className="upcoming">
              {upcoming.map((i) => (
                <li key={i.id}>
                  <div>
                    <strong>{i.title}</strong>
                    <span className="muted small">
                      {title(i.project_id)} · {formatDay(i.start_date)} → {formatDay(i.end_date)}
                    </span>
                  </div>
                  <StageBadge status={i.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h3 className="panel-h">Actividad reciente</h3>
          <ul className="upcoming">
            {[...projects]
              .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
              .slice(0, 5)
              .map((p) => (
                <li key={p.id}>
                  <button type="button" className="link-btn" onClick={() => go(p.id)}>
                    <strong>{p.title}</strong>
                    <span className="muted small">Actualizado {formatDate(p.updated_at)}</span>
                  </button>
                  <StatusBadge status={p.status} />
                </li>
              ))}
          </ul>
        </section>
      </div>
    </>
  );
}

// ---------- Tablero de avance ----------
function ClientBoard({
  projects,
  schedule,
  go,
}: {
  projects: Project[];
  schedule: ScheduleItem[];
  go: (id: string) => void;
}) {
  if (projects.length === 0) return <p className="empty">Todavía no tienes proyectos.</p>;
  const ordered = [...projects].sort((a, b) => Number(ACTIVE(b)) - Number(ACTIVE(a)));
  return (
    <ul className="board">
      {ordered.map((p) => {
        const stages = schedule.filter((i) => i.project_id === p.id);
        const current = stages.find((i) => i.status === 'en_curso') ?? stages.find((i) => i.status === 'pendiente');
        const last = stages.length ? stages[stages.length - 1].end_date : null;
        return (
          <li key={p.id} className="board-card">
            <div className="board-head">
              <strong>{p.title}</strong>
              <StatusBadge status={p.status} />
            </div>
            <span className="muted small">{p.service}</span>
            <div className="board-progress">
              <span className="board-pct">{projectProgress(p)}%</span>
              <ProgressBar value={projectProgress(p)} label={false} />
            </div>
            <dl className="board-meta">
              {current && (
                <>
                  <dt>Etapa actual</dt>
                  <dd>{current.title}</dd>
                </>
              )}
              {last && (
                <>
                  <dt>Fin estimado</dt>
                  <dd>{formatDay(last)}</dd>
                </>
              )}
              {stages.length > 0 && (
                <>
                  <dt>Etapas</dt>
                  <dd>
                    {stages.filter((i) => i.status === 'completada').length} de {stages.length} completadas
                  </dd>
                </>
              )}
            </dl>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(p.id)}>
              Ver detalle
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ---------- Cronograma ----------
function ClientSchedule({ projects, schedule }: { projects: Project[]; schedule: ScheduleItem[] }) {
  const shared = projects.filter((p) => p.schedule_shared);
  if (shared.length === 0) {
    return <p className="empty">Cuando el equipo comparta el cronograma de un proyecto, lo verás aquí.</p>;
  }
  return (
    <div className="schedules">
      {shared.map((p) => (
        <section key={p.id} id={`crono-${p.id}`} className="card schedule-card">
          <div className="board-head">
            <h3 className="panel-h">{p.title}</h3>
            <StatusBadge status={p.status} />
          </div>
          <ProgressBar value={projectProgress(p)} />
          <Timeline items={schedule.filter((i) => i.project_id === p.id)} />
        </section>
      ))}
    </div>
  );
}

function EmptyProjects({ onRequest }: { onRequest: () => void }) {
  return (
    <div className="empty">
      <p>Todavía no tienes proyectos.</p>
      <button type="button" className="btn btn-primary btn-sm" onClick={onRequest}>
        <Plus size={16} /> Solicitar mi primer proyecto
      </button>
    </div>
  );
}

// ---------- Proyectos ----------
function ClientProjects({
  me,
  projects,
  open,
  setOpen,
  reload,
}: {
  me: Profile;
  projects: Project[];
  open: string | null;
  setOpen: (id: string | null) => void;
  reload: () => Promise<void>;
}) {
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function request(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => text(f, k);
    setError('');
    try {
      await createProject({
        client_id: me.id,
        title: get('title'),
        service: get('service'),
        description: get('description'),
      });
      setRequesting(false);
      setNotice('Solicitud enviada. El equipo la revisará y verás las novedades aquí.');
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos enviar la solicitud.');
    }
  }

  return (
    <>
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

      {projects.length === 0 ? (
        <EmptyProjects onRequest={() => setRequesting(true)} />
      ) : (
        <ul className="cards">
          {projects.map((p) => (
            <li key={p.id} id={`proyecto-${p.id}`} className={`card ${open === p.id ? 'is-open' : ''}`}>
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
                <span className="card-progress">
                  <ProgressBar value={projectProgress(p)} />
                </span>
                <StatusBadge status={p.status} />
              </button>
              {open === p.id && <ProjectDetail project={p} me={me} onChanged={() => void reload()} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ProfileForm({ me }: { me: Profile }) {
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function save(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => text(f, k);
    try {
      const rawWa = get('whatsapp_phone');
      const whatsapp = normalizePhone(rawWa);
      if (rawWa && !whatsapp)
        throw new Error('Revisa el WhatsApp: usa el formato internacional, por ejemplo +54 9 11 2233 4455.');
      const wantsWa = f.get('notify_whatsapp') === 'on';
      if (wantsWa && !whatsapp) throw new Error('Para recibir avisos por WhatsApp indica tu número.');
      await updateMyProfile(me.id, {
        full_name: get('full_name'),
        company: get('company'),
        phone: get('phone'),
        whatsapp_phone: whatsapp,
        notify_email: f.get('notify_email') === 'on',
        notify_whatsapp: wantsWa,
        // Registro del consentimiento: se guarda la primera vez que lo activa.
        whatsapp_opt_in_at: wantsWa ? (me.whatsapp_opt_in_at ?? new Date().toISOString()) : null,
      });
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
        <label className="field">
          <span>WhatsApp</span>
          <input
            name="whatsapp_phone"
            type="tel"
            defaultValue={me.whatsapp_phone ? `+${me.whatsapp_phone}` : ''}
            maxLength={20}
            placeholder="+54 9 11 2233 4455"
          />
          <small>Con código de país.</small>
        </label>
        <div className="field prefs">
          <span>Avisos</span>
          <label className="check">
            <input type="checkbox" name="notify_email" defaultChecked={me.notify_email} /> Recibir avisos por email
          </label>
          <label className="check">
            <input type="checkbox" name="notify_whatsapp" defaultChecked={me.notify_whatsapp} /> Acepto recibir avisos
            de mis proyectos por WhatsApp
          </label>
        </div>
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
