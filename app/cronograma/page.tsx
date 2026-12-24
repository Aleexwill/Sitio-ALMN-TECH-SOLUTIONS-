'use client';
import '../panel.css';
import { Fragment, useEffect, useState } from 'react';
import { ArrowLeft, Download, Maximize2, Minimize2 } from 'lucide-react';
import { useSession } from '@/components/portal/use-session';
import { Loading, PanelMessage } from '@/components/portal/panel-shell';
import { StatusBadge } from '@/components/portal/project-detail';
import { CompanyBrand, companyFooter, useCompanyInfo } from '@/components/portal/company';
import { PhaseBadge, PhaseSteps, ProgressBar, StageBadge, Timeline, phaseProgress } from '@/components/portal/schedule';
import {
  formatDay,
  getProject,
  listPhases,
  listSchedule,
  projectProgress,
  stagesProgress,
  type Profile,
  type Project,
  type ProjectPhase,
  type ScheduleItem,
} from '@/lib/db';

/**
 * Presentación del cronograma de un proyecto: vista limpia para mostrar en una reunión
 * (pantalla completa) y para descargar como PDF. /cronograma?proyecto=<id>
 */
export default function SchedulePresentationPage() {
  const state = useSession();

  useEffect(() => {
    if (state.status === 'signed-out') {
      const next = window.location.pathname + window.location.search;
      window.location.replace(`/acceso?next=${encodeURIComponent(next)}`);
    }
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
  if (state.status !== 'ready') return <Loading />;
  return <Presentation me={state.profile} />;
}

type Loaded = { project: Project; items: ScheduleItem[]; phases: ProjectPhase[] };

function Presentation({ me }: { me: Profile }) {
  const id = new URLSearchParams(window.location.search).get('proyecto') ?? '';
  const isStaff = me.role !== 'cliente';
  const back = isStaff ? '/admin' : `/portal?vista=cronograma&proyecto=${encodeURIComponent(id)}`;
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [full, setFull] = useState(false);
  const company = useCompanyInfo();

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const project = id ? await getProject(id) : null;
        if (!project) throw new Error('No encontramos ese proyecto o no tienes acceso.');
        if (!isStaff && !project.schedule_shared) throw new Error('El equipo todavía no compartió este cronograma.');
        const [items, phases] = await Promise.all([listSchedule([id]), listPhases([id])]);
        if (!alive) return;
        setData({ project, items, phases });
        document.title = `Cronograma · ${project.title} | ALMN PROJECTS`;
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'No pudimos cargar el cronograma.');
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, isStaff]);

  useEffect(() => {
    const sync = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  function toggleFull() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  if (error) {
    return (
      <PanelMessage title="Cronograma no disponible">
        <p>{error}</p>
        <a className="btn btn-ghost btn-sm" href={back}>
          <ArrowLeft size={15} /> Volver
        </a>
      </PanelMessage>
    );
  }
  if (!data) return <Loading />;

  const { project, items, phases } = data;
  const progress = project.status === 'entregado' ? 100 : (stagesProgress(items, phases) ?? projectProgress(project));
  const starts = items.map((i) => i.start_date).filter((d): d is string => Boolean(d));
  const ends = items.map((i) => i.end_date ?? i.start_date).filter((d): d is string => Boolean(d));
  const first = starts.length ? starts.reduce((a, b) => (b < a ? b : a)) : null;
  const last = ends.length ? ends.reduce((a, b) => (b > a ? b : a)) : null;
  const parents = new Set(items.map((i) => i.parent_id).filter(Boolean));
  const leaves = items.filter((i) => !parents.has(i.id));
  const done = leaves.filter((i) => i.status === 'completada').length;
  const current = phases.find((f) => f.status === 'en_curso');
  const client = project.client?.company || project.client?.full_name || project.client?.email || '';
  const today = new Date().toLocaleDateString('es', { day: '2-digit', month: 'long', year: 'numeric' });

  return (
    <div className="present">
      <div className="present-bar no-print">
        <a className="btn btn-ghost btn-sm" href={back}>
          <ArrowLeft size={15} /> Volver
        </a>
        <span className="present-bar-hint muted small">
          Para el PDF, elige «Guardar como PDF» como destino en la ventana que se abre.
        </span>
        {document.fullscreenEnabled && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={toggleFull}>
            {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}{' '}
            {full ? 'Salir de pantalla completa' : 'Pantalla completa'}
          </button>
        )}
        <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>
          <Download size={15} /> Descargar PDF
        </button>
      </div>

      <article className="present-doc">
        <CompanyBrand info={company} />
        <header className="present-head">
          <div>
            <p className="present-kicker">Cronograma del proyecto</p>
            <h1>{project.title}</h1>
            <p className="present-meta">
              {client && <span>{client}</span>}
              {project.service && <span>{project.service}</span>}
              <span>Actualizado al {today}</span>
            </p>
          </div>
          <StatusBadge status={project.status} />
        </header>

        <section className="present-kpis" aria-label="Resumen">
          <div className="present-kpi present-kpi-progress">
            <span>Avance general</span>
            <ProgressBar value={progress} />
          </div>
          <div className="present-kpi">
            <span>Etapas completadas</span>
            <strong>
              {done} de {leaves.length}
            </strong>
          </div>
          <div className="present-kpi">
            <span>Inicio</span>
            <strong>{first ? formatDay(first) : '—'}</strong>
          </div>
          <div className="present-kpi">
            <span>Fin previsto</span>
            <strong>{last ? formatDay(last) : '—'}</strong>
          </div>
          {phases.length > 0 && (
            <div className="present-kpi">
              <span>Módulo actual</span>
              <strong>
                {current ? current.title : phases.every((f) => f.status === 'completado') ? 'Todos completados' : '—'}
              </strong>
            </div>
          )}
        </section>

        {phases.length > 0 && (
          <section className="present-section">
            <PhaseSteps phases={phases} items={items} />
          </section>
        )}

        <section className="present-section present-gantt">
          <h2>Diagrama de Gantt</h2>
          <Timeline items={items} phases={phases} />
        </section>

        <section className="present-section present-detail">
          <h2>Detalle de etapas</h2>
          <StageTable items={items} phases={phases} />
        </section>

        <footer className="present-foot">
          {companyFooter(company)} · Cronograma de «{project.title}» al {today}
        </footer>
      </article>
    </div>
  );
}

/** Tabla de etapas por módulo, con sub-etapas, fechas y estado. */
function StageTable({ items, phases }: { items: ScheduleItem[]; phases: ProjectPhase[] }) {
  if (items.length === 0 && phases.length === 0) {
    return <p className="muted">Este cronograma todavía no tiene etapas.</p>;
  }
  const ids = new Set(phases.map((f) => f.id));
  const groups: { key: string; phase: ProjectPhase | null; number: number; rows: ScheduleItem[] }[] = phases.map(
    (phase, n) => ({ key: phase.id, phase, number: n + 1, rows: items.filter((i) => i.phase_id === phase.id) }),
  );
  const loose = items.filter((i) => !i.phase_id || !ids.has(i.phase_id));
  if (loose.length) groups.push({ key: 'otras', phase: null, number: 0, rows: loose });
  const dates = (i: ScheduleItem) =>
    i.start_date ? [formatDay(i.start_date), formatDay(i.end_date ?? i.start_date)] : ['Sin fecha', ''];

  return (
    <div className="present-table-wrap">
      <table className="present-table">
        <thead>
          <tr>
            <th>Etapa</th>
            <th>Inicio</th>
            <th>Fin</th>
            <th>Estado</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const rowIds = new Set(g.rows.map((i) => i.id));
            const tops = g.rows.filter((i) => !i.parent_id || !rowIds.has(i.parent_id));
            return (
              <Fragment key={g.key}>
                {(phases.length > 0 || g.phase) && (
                  <tr className="present-group">
                    <td colSpan={3}>
                      {g.phase ? `${g.number}. ${g.phase.title}` : 'Otras etapas'}
                      {g.phase && <small> · {phaseProgress(g.phase, items)} %</small>}
                    </td>
                    <td>{g.phase && <PhaseBadge status={g.phase.status} />}</td>
                  </tr>
                )}
                {tops.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      Todavía sin etapas.
                    </td>
                  </tr>
                )}
                {tops.map((top) => (
                  <Fragment key={top.id}>
                    {[top, ...g.rows.filter((c) => c.parent_id === top.id)].map((i) => {
                      const [from, to] = dates(i);
                      return (
                        <tr key={i.id} className={i.parent_id ? 'is-child' : ''}>
                          <td>
                            {i.parent_id ? '↳ ' : ''}
                            {i.title}
                            {i.description && <small className="muted"> — {i.description}</small>}
                          </td>
                          <td>{from}</td>
                          <td>{to}</td>
                          <td>
                            <StageBadge status={i.status} />
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
