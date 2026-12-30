'use client';
import '../panel.css';
import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Plus } from 'lucide-react';
import { homeFor, useSession } from '@/components/portal/use-session';
import { Loading, PanelMessage, PanelShell } from '@/components/portal/panel-shell';
import { ClientBilling } from '@/components/portal/billing';
import { ProjectDetail, StatusBadge } from '@/components/portal/project-detail';
import {
  createProject,
  formatDate,
  formatDay,
  listProjects,
  listPhases,
  listSchedule,
  projectProgress,
  type Profile,
  type Project,
  type ProjectPhase,
  type ScheduleItem,
} from '@/lib/db';
import { ClientQuotes } from '@/components/portal/quotes';
import { ClientTests } from '@/components/portal/tests';
import { PhaseSteps, PresentLink, ProgressBar, StageBadge, Timeline } from '@/components/portal/schedule';
import { ProfileForm } from '@/components/portal/profile-form';
import { text } from '@/lib/form';
import { usePublicServices } from '@/lib/services';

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

type View = 'resumen' | 'tablero' | 'proyectos' | 'cronograma' | 'pruebas' | 'presupuestos' | 'pagos' | 'datos';
const VIEWS: { id: View; label: string }[] = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'tablero', label: 'Tablero' },
  { id: 'proyectos', label: 'Proyectos' },
  { id: 'cronograma', label: 'Cronograma' },
  { id: 'pruebas', label: 'Pruebas' },
  { id: 'presupuestos', label: 'Presupuestos' },
  { id: 'pagos', label: 'Pagos' },
  { id: 'datos', label: 'Mis datos' },
];
const ACTIVE = (p: Project) => !['entregado', 'cancelado'].includes(p.status);

function ClientPortal({ me }: { me: Profile }) {
  const params = new URLSearchParams(window.location.search);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [schedule, setSchedule] = useState<ScheduleItem[]>([]);
  const [phases, setPhases] = useState<ProjectPhase[]>([]);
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
      const sharedIds = list.filter((p) => p.schedule_shared).map((p) => p.id);
      const [items, f] = await Promise.all([listSchedule(sharedIds), listPhases(sharedIds)]);
      setSchedule(items);
      setPhases(f);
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
      ) : view === 'pagos' ? (
        <ClientBilling />
      ) : projects === null ? (
        !error && <p className="muted">Cargando…</p>
      ) : view === 'resumen' ? (
        <ClientSummary projects={projects} schedule={schedule} go={goTo} setView={setView} />
      ) : view === 'tablero' ? (
        <ClientBoard projects={projects} schedule={schedule} go={goTo} />
      ) : view === 'presupuestos' ? (
        <ClientQuotes projects={projects} />
      ) : view === 'pruebas' ? (
        <ClientTests projects={projects} />
      ) : view === 'cronograma' ? (
        <ClientSchedule projects={projects} schedule={schedule} phases={phases} />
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
                      {title(i.project_id)} ·{' '}
                      {i.start_date
                        ? `${formatDay(i.start_date)} → ${formatDay(i.end_date ?? i.start_date)}`
                        : 'Sin fecha'}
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
        const last = stages.reduce<string | null>(
          (m, i) => (i.end_date && (!m || i.end_date > m) ? i.end_date : m),
          null,
        );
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
function ClientSchedule({
  projects,
  schedule,
  phases,
}: {
  projects: Project[];
  schedule: ScheduleItem[];
  phases: ProjectPhase[];
}) {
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
            <PresentLink projectId={p.id} />
          </div>
          <ProgressBar value={projectProgress(p)} />
          <PhaseSteps
            phases={phases.filter((f) => f.project_id === p.id)}
            items={schedule.filter((i) => i.project_id === p.id)}
          />
          <Timeline
            items={schedule.filter((i) => i.project_id === p.id)}
            phases={phases.filter((f) => f.project_id === p.id)}
          />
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
  const services = usePublicServices();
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
            <select name="service" key={services[0]?.id} defaultValue={services[0]?.title}>
              {services.map((s) => (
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
