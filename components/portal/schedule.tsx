'use client';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { CalendarDays, Plus, Trash2 } from 'lucide-react';
import {
  STAGE_STATUS_LABEL,
  addScheduleItem,
  deleteScheduleItem,
  formatDay,
  listSchedule,
  projectProgress,
  stagesProgress,
  updateProject,
  updateScheduleItem,
  type Profile,
  type Project,
  type ScheduleItem,
  type StageStatus,
} from '@/lib/db';
import { text } from '@/lib/form';
import { NotifyClient } from './notify-client';

const STAGES = Object.keys(STAGE_STATUS_LABEL) as StageStatus[];
const DAY = 86_400_000;
const toTime = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

/** Hoy (fecha local) en la misma escala que toTime. */
function todayTime() {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

export function ProgressBar({ value, label = true }: { value: number; label?: boolean }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="progress" role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
      <div className="progress-track">
        <i style={{ width: `${v}%` }} />
      </div>
      {label && <strong>{v}%</strong>}
    </div>
  );
}

export function StageBadge({ status }: { status: StageStatus }) {
  return <span className={`stage stage-${status}`}>{STAGE_STATUS_LABEL[status]}</span>;
}

/** Línea de tiempo (tipo Gantt) de solo lectura. */
export function Timeline({ items }: { items: ScheduleItem[] }) {
  if (items.length === 0) return <p className="muted">Este cronograma todavía no tiene etapas.</p>;
  const start = Math.min(...items.map((i) => toTime(i.start_date)));
  const end = Math.max(...items.map((i) => toTime(i.end_date))) + DAY;
  const span = end - start;
  const today = todayTime();
  const todayPct = today >= start && today < end ? ((today - start) / span) * 100 : null;

  return (
    <ol className="timeline-gantt">
      {items.map((i) => {
        const left = ((toTime(i.start_date) - start) / span) * 100;
        const width = ((toTime(i.end_date) + DAY - toTime(i.start_date)) / span) * 100;
        return (
          <li key={i.id} className={`gantt-row gantt-${i.status}`}>
            <div className="gantt-info">
              <strong>{i.title}</strong>
              <span className="muted">
                {formatDay(i.start_date)} → {formatDay(i.end_date)}
              </span>
              {i.description && <p className="muted small">{i.description}</p>}
            </div>
            <StageBadge status={i.status} />
            <div className="gantt-track" aria-hidden="true">
              <i style={{ left: `${left}%`, width: `${Math.max(width, 1.5)}%` }} />
              {todayPct !== null && <b className="gantt-today" style={{ left: `${todayPct}%` }} />}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Cronograma dentro del detalle del proyecto. El equipo lo edita; el cliente lo ve si está compartido. */
export function ProjectSchedule({ project, me, onChanged }: { project: Project; me: Profile; onChanged: () => void }) {
  const isStaff = me.role !== 'cliente';
  const [items, setItems] = useState<ScheduleItem[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [shared, setShared] = useState(project.schedule_shared);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setItems(await listSchedule([project.id]));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar el cronograma.');
    }
  }, [project.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: () => Promise<void>, refreshProject = true) {
    setError('');
    try {
      await action();
      await load();
      if (refreshProject) onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos guardar el cambio.');
    }
  }

  async function add(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const start = text(f, 'start_date');
    const end = text(f, 'end_date') || start;
    if (end < start) {
      setError('La fecha de fin no puede ser anterior a la de inicio.');
      return;
    }
    await run(async () => {
      await addScheduleItem({
        project_id: project.id,
        title: text(f, 'title'),
        description: text(f, 'description'),
        start_date: start,
        end_date: end,
        created_by: me.id,
      });
      setAdding(false);
    });
  }

  const hasItems = (items?.length ?? 0) > 0;
  // Con etapas, el avance se calcula al instante con las mismas reglas que la base.
  const fromStages = items && project.status !== 'entregado' ? stagesProgress(items) : null;
  const progress = fromStages ?? projectProgress(project);

  async function toggleShared(next: boolean) {
    setShared(next);
    setError('');
    try {
      await updateProject(project.id, { schedule_shared: next });
      onChanged();
    } catch (e) {
      setShared(!next);
      setError(e instanceof Error ? e.message : 'No pudimos guardar el cambio.');
    }
  }

  return (
    <div className="schedule">
      <div className="links-head">
        <h4 className="detail-h">
          <CalendarDays size={15} /> Cronograma y avance
        </h4>
        {isStaff && (
          <label className="check">
            <input type="checkbox" checked={shared} onChange={(e) => void toggleShared(e.target.checked)} /> Compartido
            con el cliente
          </label>
        )}
        {isStaff && shared && <NotifyClient project={project} kind="cronograma" id={project.id} />}
      </div>

      <ProgressBar value={progress} />
      {isStaff && !hasItems && items !== null && (
        <label className="field field-inline progress-manual">
          <span>Avance manual</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            defaultValue={project.progress}
            onPointerUp={(e) =>
              void run(() => updateProject(project.id, { progress: Number((e.target as HTMLInputElement).value) }))
            }
            onKeyUp={(e) =>
              void run(() => updateProject(project.id, { progress: Number((e.target as HTMLInputElement).value) }))
            }
          />
        </label>
      )}
      {isStaff && hasItems && (
        <p className="muted small">
          El avance se calcula con las etapas: completada 100 %, en curso 50 %, pendiente 0 %.
        </p>
      )}

      {items === null ? (
        !error && <p className="muted">Cargando…</p>
      ) : !isStaff ? (
        project.schedule_shared ? (
          <Timeline items={items} />
        ) : (
          <p className="muted">El equipo todavía no compartió el cronograma de este proyecto.</p>
        )
      ) : (
        <>
          {hasItems && (
            <ul className="stage-list">
              {items.map((i) => (
                <li key={i.id}>
                  <div>
                    <strong>{i.title}</strong>
                    <span className="muted small">
                      {formatDay(i.start_date)} → {formatDay(i.end_date)}
                    </span>
                  </div>
                  <select
                    aria-label={`Estado de ${i.title}`}
                    value={i.status}
                    onChange={(e) =>
                      void run(() => updateScheduleItem(i.id, { status: e.target.value as StageStatus }))
                    }
                  >
                    {STAGES.map((s) => (
                      <option key={s} value={s}>
                        {STAGE_STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Eliminar ${i.title}`}
                    onClick={() => {
                      if (window.confirm(`¿Eliminar la etapa "${i.title}"?`)) void run(() => deleteScheduleItem(i.id));
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {adding ? (
            <form className="stage-form" onSubmit={add}>
              <label className="field">
                <span>Etapa</span>
                <input name="title" required minLength={2} maxLength={160} placeholder="Ej.: Diseño de pantallas" />
              </label>
              <label className="field">
                <span>Inicio</span>
                <input name="start_date" type="date" required />
              </label>
              <label className="field">
                <span>Fin</span>
                <input name="end_date" type="date" />
              </label>
              <label className="field stage-form-desc">
                <span>Detalle (opcional)</span>
                <input name="description" maxLength={2000} />
              </label>
              <div className="form-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Agregar etapa
                </button>
              </div>
            </form>
          ) : (
            <button type="button" className="btn btn-ghost btn-sm add-stage" onClick={() => setAdding(true)}>
              <Plus size={15} /> Agregar etapa
            </button>
          )}
        </>
      )}
      {error && (
        <p className="form-msg form-msg-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
