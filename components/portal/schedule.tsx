'use client';
import { Fragment, useCallback, useEffect, useState, type SyntheticEvent } from 'react';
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

type Unit = 'day' | 'week' | 'month';
const UNIT_PX: Record<Unit, number> = { day: 30, week: 64, month: 96 };
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
const utc = (t: number) => new Date(t);

/** Ajusta el rango al inicio/fin de la unidad (lunes para semanas, día 1 para meses). */
function snapRange(min: number, max: number, unit: Unit) {
  const a = utc(min);
  const b = utc(max);
  if (unit === 'month') {
    return {
      start: Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1),
      end: Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 1),
    };
  }
  if (unit === 'week') {
    const start = min - ((a.getUTCDay() + 6) % 7) * DAY;
    const end = max + (7 - ((b.getUTCDay() + 6) % 7)) * DAY;
    return { start, end };
  }
  return { start: min - DAY, end: max + 2 * DAY };
}

/** Columnas de la escala inferior y grupos de meses de la superior. */
function buildScale(start: number, end: number, unit: Unit) {
  const cols: { t: number; label: string; weekend?: boolean }[] = [];
  let t = start;
  while (t < end && cols.length < 800) {
    const d = utc(t);
    if (unit === 'month') {
      cols.push({ t, label: MONTHS[d.getUTCMonth()] });
      t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    } else if (unit === 'week') {
      cols.push({ t, label: `${d.getUTCDate()}/${d.getUTCMonth() + 1}` });
      t += 7 * DAY;
    } else {
      cols.push({ t, label: String(d.getUTCDate()), weekend: d.getUTCDay() === 0 || d.getUTCDay() === 6 });
      t += DAY;
    }
  }
  const groups: { t: number; end: number; label: string }[] = [];
  if (unit === 'month') {
    let y = utc(start).getUTCFullYear();
    let gStart = start;
    for (const c of cols) {
      const cy = utc(c.t).getUTCFullYear();
      if (cy !== y) {
        groups.push({ t: gStart, end: c.t, label: String(y) });
        y = cy;
        gStart = c.t;
      }
    }
    groups.push({ t: gStart, end, label: String(y) });
  } else {
    let m = start;
    while (m < end) {
      const d = utc(m);
      const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
      groups.push({ t: m, end: Math.min(next, end), label: `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` });
      m = next;
    }
  }
  return { cols, groups };
}

/** Diagrama de Gantt de solo lectura: etapas en filas, tiempo en columnas, línea de hoy. */
/** En pantallas angostas, desplaza el Gantt para que la línea de hoy quede a la vista. */
function scrollToToday(el: HTMLDivElement | null, todayPct: number | null) {
  if (!el || todayPct === null || el.dataset.scrolled || el.scrollWidth <= el.clientWidth) return;
  el.dataset.scrolled = '1';
  const label = el.querySelector<HTMLElement>('.gantt-label')?.offsetWidth ?? 0;
  const lane = el.scrollWidth - label;
  el.scrollLeft = Math.max(0, (lane * todayPct) / 100 - (el.clientWidth - label) / 3);
}

export function Timeline({ items }: { items: ScheduleItem[] }) {
  if (items.length === 0) return <p className="muted">Este cronograma todavía no tiene etapas.</p>;
  const min = Math.min(...items.map((i) => toTime(i.start_date)));
  const max = Math.max(...items.map((i) => toTime(i.end_date)));
  const days = (max - min) / DAY + 1;
  const unit: Unit = days <= 45 ? 'day' : days <= 200 ? 'week' : 'month';
  const { start, end } = snapRange(min, max, unit);
  const { cols, groups } = buildScale(start, end, unit);
  const span = end - start;
  const pct = (t: number) => ((t - start) / span) * 100;
  const today = todayTime();
  const todayPct = today >= start && today < end ? pct(today + DAY / 2) : null;
  const width = cols.length * UNIT_PX[unit];

  return (
    <div className="gantt" role="figure" aria-label="Diagrama de Gantt del cronograma">
      <div className="gantt-scroll" ref={(el) => scrollToToday(el, todayPct)}>
        <div className="gantt-grid" style={{ ['--gantt-w' as string]: `${width}px` }}>
          <div className="gantt-head gantt-label">Etapa</div>
          <div className="gantt-head gantt-scale">
            <div className="gantt-groups">
              {groups.map((g) => (
                <span key={g.t} style={{ left: `${pct(g.t)}%`, width: `${pct(g.end) - pct(g.t)}%` }}>
                  {pct(g.end) - pct(g.t) >= 8 ? g.label : ''}
                </span>
              ))}
            </div>
            <div className="gantt-units">
              {cols.map((c, n) => (
                <span
                  key={c.t}
                  className={c.weekend ? 'is-weekend' : ''}
                  style={{ left: `${pct(c.t)}%`, width: `${100 / cols.length}%` }}
                  title={n === 0 || unit !== 'day' ? undefined : formatDay(new Date(c.t).toISOString().slice(0, 10))}
                >
                  {c.label}
                </span>
              ))}
            </div>
          </div>

          {items.map((i) => {
            const s = toTime(i.start_date);
            const e = toTime(i.end_date) + DAY;
            const milestone = i.start_date === i.end_date && unit !== 'day';
            const range = `${formatDay(i.start_date)} → ${formatDay(i.end_date)}`;
            const short = (d: string) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`;
            const label = `${short(i.start_date)} → ${short(i.end_date)}`;
            const narrow = (e - s) / span < Math.max(0.1, (label.length * 7 + 16) / Math.max(width, 900));
            const flip = narrow && pct(e) > 80;
            return (
              <Fragment key={i.id}>
                <div className="gantt-label gantt-row-label">
                  <strong title={i.description || undefined}>{i.title}</strong>
                  <StageBadge status={i.status} />
                </div>
                <div className="gantt-lane">
                  {cols.map((c) =>
                    c.weekend ? (
                      <i
                        key={c.t}
                        className="gantt-weekend"
                        style={{ left: `${pct(c.t)}%`, width: `${100 / cols.length}%` }}
                      />
                    ) : (
                      <i key={c.t} className="gantt-line" style={{ left: `${pct(c.t)}%` }} />
                    ),
                  )}
                  {milestone ? (
                    <span
                      className={`gantt-milestone gantt-${i.status}`}
                      style={{ left: `${pct(s + DAY / 2)}%` }}
                      title={`${i.title}: ${formatDay(i.start_date)} · ${STAGE_STATUS_LABEL[i.status]}`}
                    />
                  ) : (
                    <span
                      className={`gantt-bar gantt-${i.status}${narrow ? ' is-narrow' : ''}${flip ? ' is-flip' : ''}`}
                      style={{ left: `${pct(s)}%`, width: `${pct(e) - pct(s)}%` }}
                      title={`${i.title}: ${range} · ${STAGE_STATUS_LABEL[i.status]}`}
                    >
                      <em>{label}</em>
                    </span>
                  )}
                  {todayPct !== null && <b className="gantt-today" style={{ left: `${todayPct}%` }} />}
                </div>
              </Fragment>
            );
          })}
          {todayPct !== null && (
            <>
              <div className="gantt-label" />
              <div className="gantt-today-tag-row">
                <span className="gantt-today-tag" style={{ left: `${todayPct}%` }}>
                  Hoy
                </span>
              </div>
            </>
          )}
        </div>
      </div>
      <ul className="gantt-legend" aria-label="Referencias">
        {STAGES.map((st) => (
          <li key={st}>
            <i className={`gantt-${st}`} /> {STAGE_STATUS_LABEL[st]}
          </li>
        ))}
      </ul>
    </div>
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
          {hasItems && <Timeline items={items} />}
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
