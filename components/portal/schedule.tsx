'use client';
import { Fragment, useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Check,
  CornerDownRight,
  Layers,
  Pencil,
  Plus,
  Presentation,
  Trash2,
} from 'lucide-react';
import {
  PHASE_STATUS_LABEL,
  STAGE_STATUS_LABEL,
  addPhase,
  addScheduleItem,
  deletePhase,
  deleteScheduleItem,
  formatDay,
  listPhases,
  listSchedule,
  reorderPhases,
  updatePhase,
  projectProgress,
  stagesProgress,
  updateProject,
  updateScheduleItem,
  type PhaseStatus,
  type Profile,
  type Project,
  type ProjectPhase,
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

export function PhaseBadge({ status }: { status: PhaseStatus }) {
  return <span className={`stage phase-${status}`}>{PHASE_STATUS_LABEL[status]}</span>;
}

/** Avance de un módulo: completado = 100 %; si no, el de sus etapas. */
export function phaseProgress(phase: ProjectPhase, items: ScheduleItem[]) {
  if (phase.status === 'completado') return 100;
  return stagesProgress(items.filter((i) => i.phase_id === phase.id)) ?? 0;
}

/** Fechas de un módulo: las reales si ya empezó o terminó; si no, las planificadas de sus etapas. */
function phaseRange(phase: ProjectPhase, items: ScheduleItem[]) {
  const own = items.filter((i) => i.phase_id === phase.id);
  const starts = own.map((i) => i.start_date).filter((d): d is string => Boolean(d));
  const ends = own.map((i) => i.end_date ?? i.start_date).filter((d): d is string => Boolean(d));
  return {
    plannedStart: starts.length ? starts.reduce((a, b) => (b < a ? b : a)) : null,
    plannedEnd: ends.length ? ends.reduce((a, b) => (b > a ? b : a)) : null,
  };
}

/** Línea de módulos (Presupuesto → Compras → …) con su estado, fechas y avance. */
export function PhaseSteps({ phases, items }: { phases: ProjectPhase[]; items: ScheduleItem[] }) {
  if (phases.length === 0) return null;
  const done = phases.filter((f) => f.status === 'completado').length;
  return (
    <div className="phase-steps-wrap">
      <p className="phase-steps-head">
        <Layers size={14} /> Módulos{' '}
        <span className="muted small">
          · {done} de {phases.length} completados
        </span>
      </p>
      <ol className="phase-steps">
        {phases.map((f, n) => {
          const r = phaseRange(f, items);
          const when =
            f.status === 'completado' && f.completed_on
              ? `Terminado el ${formatDay(f.completed_on)}`
              : f.status === 'en_curso' && f.started_on
                ? `Desde el ${formatDay(f.started_on)}${r.plannedEnd ? ` · fin previsto ${formatDay(r.plannedEnd)}` : ''}`
                : r.plannedStart
                  ? `Previsto: ${formatDay(r.plannedStart)} → ${formatDay(r.plannedEnd ?? r.plannedStart)}`
                  : 'Sin fechas todavía';
          return (
            <li
              key={f.id}
              className={`phase-step is-${f.status}`}
              aria-current={f.status === 'en_curso' ? 'step' : undefined}
            >
              <span className="phase-dot" aria-hidden="true">
                {f.status === 'completado' ? <Check size={13} /> : n + 1}
              </span>
              <div className="phase-body">
                <strong>{f.title}</strong>
                <PhaseBadge status={f.status} />
                <small className="muted">{when}</small>
                <ProgressBar value={phaseProgress(f, items)} />
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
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

/** En pantallas angostas, desplaza el Gantt para que la línea de hoy quede a la vista. */
function scrollToToday(el: HTMLDivElement | null, todayPct: number | null) {
  if (!el || todayPct === null || el.dataset.scrolled || el.scrollWidth <= el.clientWidth) return;
  el.dataset.scrolled = '1';
  const label = el.querySelector<HTMLElement>('.gantt-label')?.offsetWidth ?? 0;
  const lane = el.scrollWidth - label;
  el.scrollLeft = Math.max(0, (lane * todayPct) / 100 - (el.clientWidth - label) / 3);
}

// ---------- Gantt ----------

/** Rango que ocupa una etapa en el Gantt: sus fechas y las de sus sub-etapas. */
function stageRange(item: ScheduleItem, items: ScheduleItem[]) {
  const all = [item, ...items.filter((c) => c.parent_id === item.id)];
  const starts = all.map((i) => i.start_date).filter((d): d is string => Boolean(d));
  const ends = all.map((i) => i.end_date ?? i.start_date).filter((d): d is string => Boolean(d));
  if (!starts.length) return null;
  return {
    s: toTime(starts.reduce((a, b) => (b < a ? b : a))),
    e: toTime(ends.reduce((a, b) => (b > a ? b : a))) + DAY,
  };
}

/** Etapas principales en orden, cada una seguida de sus sub-etapas. */
function nested(items: ScheduleItem[]) {
  const ids = new Set(items.map((i) => i.id));
  const out: ScheduleItem[] = [];
  for (const top of items.filter((i) => !i.parent_id || !ids.has(i.parent_id))) {
    out.push(top, ...items.filter((c) => c.parent_id === top.id));
  }
  return out;
}

type Row =
  | { kind: 'phase'; phase: ProjectPhase; number: number; stages: ScheduleItem[] }
  | { kind: 'group' }
  | { kind: 'stage'; item: ScheduleItem; child: boolean; parent: boolean };

/** Filas del Gantt (solo lo que tiene fecha): sin módulos, las etapas; con módulos, cada módulo y sus etapas. */
function ganttRows(items: ScheduleItem[], phases: ProjectPhase[], numbering: ProjectPhase[]): Row[] {
  const dated = (list: ScheduleItem[]) =>
    nested(list)
      .filter((i) => stageRange(i, items))
      .map<Row>((item) => ({
        kind: 'stage',
        item,
        child: Boolean(item.parent_id),
        parent: items.some((c) => c.parent_id === item.id),
      }));
  if (phases.length === 0) return dated(items);
  const rows: Row[] = [];
  for (const phase of phases) {
    const stages = items.filter((i) => i.phase_id === phase.id);
    rows.push({ kind: 'phase', phase, number: numbering.indexOf(phase) + 1, stages });
    rows.push(...dated(stages));
  }
  const ids = new Set(numbering.map((f) => f.id));
  const loose = dated(items.filter((i) => !i.phase_id || !ids.has(i.phase_id)));
  if (loose.length) rows.push({ kind: 'group' }, ...loose);
  return rows;
}

function GanttChart({
  items,
  phases,
  numbering,
}: {
  items: ScheduleItem[];
  phases: ProjectPhase[];
  numbering: ProjectPhase[];
}) {
  const ranges = items.map((i) => stageRange(i, items)).filter((r): r is { s: number; e: number } => r !== null);
  if (ranges.length === 0) {
    return (
      <p className="muted">
        {items.length === 0
          ? 'Este cronograma todavía no tiene etapas.'
          : 'Las etapas todavía no tienen fechas: aparecerán en el diagrama cuando se las asignen.'}
      </p>
    );
  }
  const rows = ganttRows(items, phases, numbering);
  const min = Math.min(...ranges.map((r) => r.s));
  const max = Math.max(...ranges.map((r) => r.e)) - DAY;
  const days = (max - min) / DAY + 1;
  const unit: Unit = days <= 45 ? 'day' : days <= 200 ? 'week' : 'month';
  const { start, end } = snapRange(min, max, unit);
  const { cols, groups } = buildScale(start, end, unit);
  const span = end - start;
  const pct = (t: number) => ((t - start) / span) * 100;
  const now = todayTime();
  const todayPct = now >= start && now < end ? pct(now + DAY / 2) : null;
  const width = cols.length * UNIT_PX[unit];
  const short = (d: string) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`;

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

          {rows.map((row, n) => {
            const lines = cols.map((c) =>
              c.weekend ? (
                <i
                  key={c.t}
                  className="gantt-weekend"
                  style={{ left: `${pct(c.t)}%`, width: `${100 / cols.length}%` }}
                />
              ) : (
                <i key={c.t} className="gantt-line" style={{ left: `${pct(c.t)}%` }} />
              ),
            );
            const today = todayPct !== null && <b className="gantt-today" style={{ left: `${todayPct}%` }} />;
            if (row.kind === 'group') {
              return (
                <Fragment key="sin-modulo">
                  <div className="gantt-label gantt-phase-label">
                    <strong>Otras etapas</strong>
                  </div>
                  <div className="gantt-lane gantt-phase-lane">
                    {lines}
                    {today}
                  </div>
                </Fragment>
              );
            }
            if (row.kind === 'phase') {
              const f = row.phase;
              const r = row.stages
                .map((i) => stageRange(i, items))
                .filter((x): x is { s: number; e: number } => x !== null);
              const prog = phaseProgress(f, items);
              return (
                <Fragment key={f.id}>
                  <div className="gantt-label gantt-phase-label">
                    <strong title={f.description || undefined}>
                      {row.number}. {f.title}
                    </strong>
                    <PhaseBadge status={f.status} />
                  </div>
                  <div className="gantt-lane gantt-phase-lane">
                    {lines}
                    {r.length ? (
                      <span
                        className={`gantt-phase-bar phase-bar-${f.status}`}
                        style={{
                          left: `${pct(Math.min(...r.map((x) => x.s)))}%`,
                          width: `${pct(Math.max(...r.map((x) => x.e))) - pct(Math.min(...r.map((x) => x.s)))}%`,
                        }}
                        title={`Módulo ${f.title} · ${PHASE_STATUS_LABEL[f.status]} · ${prog} %`}
                      >
                        <i style={{ width: `${prog}%` }} />
                      </span>
                    ) : (
                      <em className="gantt-phase-empty">Sin etapas con fecha</em>
                    )}
                    {today}
                  </div>
                </Fragment>
              );
            }
            const i = row.item;
            const { s, e } = stageRange(i, items)!;
            const from = new Date(s).toISOString().slice(0, 10);
            const to = new Date(e - DAY).toISOString().slice(0, 10);
            const milestone = from === to && unit !== 'day' && !row.parent;
            const range = `${formatDay(from)} → ${formatDay(to)}`;
            const label = `${short(from)} → ${short(to)}`;
            const narrow = (e - s) / span < Math.max(0.1, (label.length * 7 + 16) / Math.max(width, 900));
            const flip = narrow && pct(e) > 80;
            const cls = [
              'gantt-label gantt-row-label',
              phases.length || row.child ? 'is-nested' : '',
              row.child ? 'is-child' : '',
            ].join(' ');
            return (
              <Fragment key={`${i.id}-${n}`}>
                <div className={cls}>
                  <strong title={i.description || undefined}>
                    {row.child && <CornerDownRight size={12} aria-hidden="true" />} {i.title}
                  </strong>
                  <StageBadge status={i.status} />
                </div>
                <div className="gantt-lane">
                  {lines}
                  {milestone ? (
                    <span
                      className={`gantt-milestone gantt-${i.status}`}
                      style={{ left: `${pct(s + DAY / 2)}%` }}
                      title={`${i.title}: ${formatDay(from)} · ${STAGE_STATUS_LABEL[i.status]}`}
                    />
                  ) : (
                    <span
                      className={`gantt-bar gantt-${i.status}${row.parent ? ' is-parent' : ''}${narrow ? ' is-narrow' : ''}${flip ? ' is-flip' : ''}`}
                      style={{ left: `${pct(s)}%`, width: `${pct(e) - pct(s)}%` }}
                      title={`${i.title}${row.parent ? ' (con sub-etapas)' : ''}: ${range} · ${STAGE_STATUS_LABEL[i.status]}`}
                    >
                      <em>{label}</em>
                    </span>
                  )}
                  {today}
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
        {numbering.length > 0 && (
          <li>
            <i className="gantt-legend-phase" /> Módulo (avance)
          </li>
        )}
        {items.some((i) => i.parent_id) && (
          <li>
            <i className="gantt-legend-parent" /> Etapa con sub-etapas
          </li>
        )}
      </ul>
    </div>
  );
}

/** Etapas sin fecha: se muestran como listado debajo del Gantt. */
function Undated({ items }: { items: ScheduleItem[] }) {
  const list = nested(items).filter((i) => !stageRange(i, items));
  if (list.length === 0) return null;
  const title = (id: string | null) => items.find((i) => i.id === id)?.title;
  return (
    <div className="undated">
      <p className="undated-head">
        Sin fecha todavía <span className="muted small">· {list.length}</span>
      </p>
      <ul>
        {list.map((i) => (
          <li key={i.id} className={i.parent_id ? 'is-child' : ''}>
            <span>
              {i.parent_id && <CornerDownRight size={12} aria-hidden="true" />} {i.title}
              {i.parent_id && title(i.parent_id) && <small className="muted"> · en {title(i.parent_id)}</small>}
            </span>
            <StageBadge status={i.status} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Gantt de solo lectura con etapas, sub-etapas y módulos. Con módulos, se puede ver todo el proyecto
 * o el desglose de un módulo (la escala se ajusta a ese tramo). Debajo, las etapas sin fecha.
 */
export function Timeline({ items, phases = [] }: { items: ScheduleItem[]; phases?: ProjectPhase[] }) {
  const [focus, setFocus] = useState('');
  const current = phases.find((f) => f.id === focus);
  const shownPhases = current ? [current] : phases;
  const shownItems = current ? items.filter((i) => i.phase_id === current.id) : items;
  return (
    <div className="gantt-view">
      {phases.length > 0 && (
        <div className="filter-chips gantt-focus" role="group" aria-label="Ver en el diagrama">
          <button
            type="button"
            className={`chip${focus ? '' : ' is-active'}`}
            aria-pressed={!focus}
            onClick={() => setFocus('')}
          >
            Todo el proyecto
          </button>
          {phases.map((f, n) => (
            <button
              type="button"
              key={f.id}
              className={`chip${focus === f.id ? ' is-active' : ''}`}
              aria-pressed={focus === f.id}
              onClick={() => setFocus(f.id)}
            >
              {n + 1}. {f.title}
            </button>
          ))}
        </div>
      )}
      {current && (
        <p className="muted small gantt-focus-note">
          Desglose del módulo «{current.title}» · {PHASE_STATUS_LABEL[current.status]} · {phaseProgress(current, items)}{' '}
          %{current.description ? ` · ${current.description}` : ''}
        </p>
      )}
      <GanttChart items={shownItems} phases={shownPhases} numbering={phases} />
      <Undated items={shownItems} />
    </div>
  );
}

/** Abre la presentación del cronograma (pantalla completa y PDF) en otra pestaña. */
export function PresentLink({ projectId }: { projectId: string }) {
  return (
    <a
      className="btn btn-ghost btn-xs present-link"
      href={`/cronograma?proyecto=${encodeURIComponent(projectId)}`}
      target="_blank"
      rel="noopener"
      title="Vista para presentar en pantalla completa o descargar en PDF"
    >
      <Presentation size={14} /> Presentar / PDF
    </a>
  );
}

// ---------- Edición (equipo) ----------

interface StageFields {
  title: string;
  description: string;
  start_date: string | null;
  end_date: string | null;
  phase_id: string | null;
}

/** Formulario de etapa o sub-etapa. Las fechas son opcionales. */
function StageForm({
  initial,
  parent,
  phases,
  defaultPhase,
  submitLabel,
  onSave,
  onCancel,
}: {
  initial?: ScheduleItem;
  parent?: ScheduleItem;
  phases: ProjectPhase[];
  defaultPhase: string | null;
  submitLabel: string;
  onSave: (f: StageFields) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const start = text(f, 'start_date') || null;
    const end = text(f, 'end_date') || null;
    if (end && !start) {
      setError('Indica también la fecha de inicio, o deja las dos vacías.');
      return;
    }
    if (start && end && end < start) {
      setError('La fecha de fin no puede ser anterior a la de inicio.');
      return;
    }
    setError('');
    setBusy(true);
    const ok = await onSave({
      title: text(f, 'title'),
      description: text(f, 'description'),
      start_date: start,
      end_date: start ? end || start : null,
      phase_id: parent ? parent.phase_id : text(f, 'phase_id') || null,
    });
    setBusy(false);
    if (!ok) setError('No pudimos guardar la etapa.');
  }
  return (
    <form className="stage-form" onSubmit={submit}>
      {parent && (
        <p className="stage-form-parent span-all">
          <CornerDownRight size={13} /> Sub-etapa de «{parent.title}»
        </p>
      )}
      <label className="field">
        <span>{parent ? 'Sub-etapa' : 'Etapa'}</span>
        <input
          name="title"
          required
          minLength={2}
          maxLength={160}
          defaultValue={initial?.title}
          placeholder={parent ? 'Ej.: Carga de partidas' : 'Ej.: Diseño de pantallas'}
        />
      </label>
      <label className="field">
        <span>Inicio (opcional)</span>
        <input name="start_date" type="date" defaultValue={initial?.start_date ?? ''} />
      </label>
      <label className="field">
        <span>Fin (opcional)</span>
        <input name="end_date" type="date" defaultValue={initial?.end_date ?? ''} />
      </label>
      {phases.length > 0 && !parent && !initial?.parent_id && (
        <label className="field">
          <span>Módulo</span>
          <select name="phase_id" defaultValue={initial ? (initial.phase_id ?? '') : (defaultPhase ?? '')}>
            <option value="">Sin módulo</option>
            {phases.map((f, n) => (
              <option key={f.id} value={f.id}>
                {n + 1}. {f.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field stage-form-desc">
        <span>Detalle (opcional)</span>
        <input name="description" maxLength={2000} defaultValue={initial?.description} />
      </label>
      <div className="form-actions span-all">
        {error && <span className="form-msg form-msg-error">{error}</span>}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? 'Guardando…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

/** Módulos del proyecto: alta, orden, estado y "completar e iniciar el siguiente". */
function PhaseManager({
  phases,
  items,
  run,
  projectId,
  me,
}: {
  phases: ProjectPhase[];
  items: ScheduleItem[];
  run: (action: () => Promise<void>) => Promise<boolean>;
  projectId: string;
  me: Profile;
}) {
  const [adding, setAdding] = useState(false);
  const next = (f: ProjectPhase) => phases.slice(phases.indexOf(f) + 1).find((x) => x.status === 'pendiente') ?? null;

  const allDone = (f: ProjectPhase) => {
    const own = items.filter((i) => i.phase_id === f.id);
    return own.length > 0 && own.every((i) => i.status === 'completada');
  };

  function setStatus(f: ProjectPhase, status: PhaseStatus) {
    if (status === 'completado') {
      const n = next(f);
      const open = items.filter((i) => i.phase_id === f.id && i.status !== 'completada').length;
      const msg = [
        `¿Completar el módulo «${f.title}»?`,
        open ? `Sus ${open} etapas abiertas quedarán completadas.` : '',
        n ? `Comenzará el módulo «${n.title}».` : 'Es el último módulo pendiente.',
        'Si el cronograma está compartido, le avisaremos al cliente.',
      ]
        .filter(Boolean)
        .join('\n');
      if (!window.confirm(msg)) return;
    }
    void run(() => updatePhase(f.id, { status }));
  }

  function move(f: ProjectPhase, dir: -1 | 1) {
    const ids = phases.map((x) => x.id);
    const at = ids.indexOf(f.id);
    [ids[at], ids[at + dir]] = [ids[at + dir], ids[at]];
    void run(() => reorderPhases(ids));
  }

  async function add(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await run(() =>
      addPhase({
        project_id: projectId,
        title: text(f, 'title'),
        description: text(f, 'description'),
        position: phases.length ? Math.max(...phases.map((x) => x.position)) + 1 : 0,
        status: 'pendiente',
        created_by: me.id,
      }),
    );
    if (ok) setAdding(false);
  }

  return (
    <section className="phase-manager" aria-label="Módulos del proyecto">
      <div className="links-head">
        <h5 className="detail-h">
          <Layers size={14} /> Módulos
        </h5>
        {!adding && (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setAdding(true)}>
            <Plus size={14} /> Agregar módulo
          </button>
        )}
      </div>
      {phases.length === 0 && !adding && (
        <p className="muted small">
          ¿Proyecto grande? Divídelo en módulos en orden (por ejemplo, en un ERP: Presupuesto, Compras, Ventas). Cada
          módulo tiene su cronograma y estado; pasa a «en curso» cuando empieza una de sus etapas y, al completarlo,
          comienza el siguiente.
        </p>
      )}
      {phases.length > 0 && (
        <ol className="phase-list">
          {phases.map((f, n) => {
            const nx = next(f);
            return (
              <li key={f.id} className={`is-${f.status}`}>
                <span className="phase-num">{n + 1}</span>
                <div className="phase-info">
                  <strong>{f.title}</strong>
                  <ProgressBar value={phaseProgress(f, items)} />
                  {f.status === 'en_curso' && allDone(f) && (
                    <small className="phase-ready">Todas sus etapas están completas: ya puedes cerrarlo.</small>
                  )}
                </div>
                <select
                  aria-label={`Estado del módulo ${f.title}`}
                  value={f.status}
                  onChange={(e) => setStatus(f, e.target.value as PhaseStatus)}
                >
                  {(Object.keys(PHASE_STATUS_LABEL) as PhaseStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {PHASE_STATUS_LABEL[st]}
                    </option>
                  ))}
                </select>
                {f.status === 'en_curso' && (
                  <button type="button" className="btn btn-primary btn-xs" onClick={() => setStatus(f, 'completado')}>
                    <Check size={14} /> {nx ? `Completar e iniciar «${nx.title}»` : 'Completar módulo'}
                  </button>
                )}
                <div className="phase-tools">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Subir ${f.title}`}
                    disabled={n === 0}
                    onClick={() => move(f, -1)}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Bajar ${f.title}`}
                    disabled={n === phases.length - 1}
                    onClick={() => move(f, 1)}
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Eliminar módulo ${f.title}`}
                    onClick={() => {
                      if (
                        window.confirm(
                          `¿Eliminar el módulo «${f.title}»? Sus etapas no se borran: quedan en el cronograma, sin módulo.`,
                        )
                      )
                        void run(() => deletePhase(f.id));
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {adding && (
        <form className="phase-form" onSubmit={(e) => void add(e)}>
          <label className="field">
            <span>Módulo</span>
            <input name="title" required minLength={2} maxLength={120} placeholder="Ej.: Presupuesto" />
          </label>
          <label className="field">
            <span>Descripción (opcional)</span>
            <input name="description" maxLength={2000} placeholder="Qué incluye este módulo" />
          </label>
          <div className="form-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              Agregar módulo
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

type FormState =
  | { mode: 'new'; phase: string | null; parent?: ScheduleItem }
  | { mode: 'edit'; item: ScheduleItem }
  | null;

/** Cronograma dentro del detalle del proyecto. El equipo lo edita; el cliente lo ve si está compartido. */
export function ProjectSchedule({ project, me, onChanged }: { project: Project; me: Profile; onChanged: () => void }) {
  const isStaff = me.role !== 'cliente';
  const [items, setItems] = useState<ScheduleItem[] | null>(null);
  const [phases, setPhases] = useState<ProjectPhase[]>([]);
  const [form, setForm] = useState<FormState>(null);
  const [shared, setShared] = useState(project.schedule_shared);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [i, f] = await Promise.all([listSchedule([project.id]), listPhases([project.id])]);
      setItems(i);
      setPhases(f);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar el cronograma.');
    }
  }, [project.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: () => Promise<void>) {
    setError('');
    try {
      await action();
      await load();
      onChanged();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos guardar el cambio.');
      await load();
      return false;
    }
  }

  async function save(fields: StageFields) {
    const current = form;
    if (!current) return false;
    const ok = await run(async () => {
      if (current.mode === 'edit') {
        await updateScheduleItem(current.item.id, current.item.parent_id ? { ...fields, phase_id: undefined } : fields);
      } else {
        await addScheduleItem({
          ...fields,
          project_id: project.id,
          parent_id: current.parent?.id ?? null,
          created_by: me.id,
        });
      }
    });
    if (ok) setForm(null);
    return ok;
  }

  const list = items ?? [];
  const hasItems = list.length > 0;
  // Con etapas, el avance se calcula al instante con las mismas reglas que la base.
  const fromStages = items && project.status !== 'entregado' ? stagesProgress(list, phases) : null;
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

  function formFor(target: FormState, key: string) {
    if (!target) return null;
    const match =
      (target.mode === 'edit' && key === `edit:${target.item.id}`) ||
      (target.mode === 'new' && key === `new:${target.parent?.id ?? target.phase ?? 'none'}`);
    if (!match) return null;
    return (
      <li className="stage-form-row">
        <StageForm
          initial={target.mode === 'edit' ? target.item : undefined}
          parent={target.mode === 'new' ? target.parent : undefined}
          phases={phases}
          defaultPhase={target.mode === 'new' ? target.phase : null}
          submitLabel={
            target.mode === 'edit' ? 'Guardar cambios' : target.parent ? 'Agregar sub-etapa' : 'Agregar etapa'
          }
          onSave={save}
          onCancel={() => setForm(null)}
        />
      </li>
    );
  }

  function stageRow(i: ScheduleItem) {
    const children = list.filter((c) => c.parent_id === i.id);
    const isParent = children.length > 0;
    const dates = i.start_date
      ? `${formatDay(i.start_date)} → ${formatDay(i.end_date ?? i.start_date)}`
      : isParent && stageRange(i, list)
        ? 'Según sus sub-etapas'
        : 'Sin fecha';
    return (
      <Fragment key={i.id}>
        <li className={i.parent_id ? 'is-child' : ''}>
          <div>
            <strong>
              {i.parent_id && <CornerDownRight size={12} aria-hidden="true" />} {i.title}
            </strong>
            <span className={`small ${i.start_date ? 'muted' : 'stage-undated'}`}>
              {dates}
              {isParent && ` · ${children.length} sub-etapa${children.length === 1 ? '' : 's'}`}
            </span>
          </div>
          {isParent ? (
            <span title="El estado se calcula con sus sub-etapas">
              <StageBadge status={i.status} />
            </span>
          ) : (
            <select
              aria-label={`Estado de ${i.title}`}
              value={i.status}
              onChange={(e) => void run(() => updateScheduleItem(i.id, { status: e.target.value as StageStatus }))}
            >
              {STAGES.map((st) => (
                <option key={st} value={st}>
                  {STAGE_STATUS_LABEL[st]}
                </option>
              ))}
            </select>
          )}
          <div className="stage-tools">
            {!i.parent_id && (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                aria-label={`Desglosar ${i.title} en sub-etapas`}
                onClick={() => setForm({ mode: 'new', phase: i.phase_id, parent: i })}
              >
                <Plus size={13} /> Sub-etapa
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              aria-label={`Editar ${i.title}`}
              onClick={() => setForm({ mode: 'edit', item: i })}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Eliminar ${i.title}`}
              onClick={() => {
                const extra = isParent ? ` y sus ${children.length} sub-etapas` : '';
                if (window.confirm(`¿Eliminar la etapa «${i.title}»${extra}?`))
                  void run(() => deleteScheduleItem(i.id));
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </li>
        {formFor(form, `edit:${i.id}`)}
        {children.map((c) => (
          <Fragment key={c.id}>{stageRow(c)}</Fragment>
        ))}
        {formFor(form, `new:${i.id}`)}
      </Fragment>
    );
  }

  function stageGroup(key: string, title: string | null, groupItems: ScheduleItem[], phase: string | null) {
    const tops = groupItems.filter((i) => !i.parent_id);
    return (
      <div className="stage-group" key={key}>
        {title && <p className="stage-group-head">{title}</p>}
        <ul className="stage-list">
          {tops.length === 0 && <li className="muted small stage-empty">Todavía no tiene etapas.</li>}
          {tops.map((i) => stageRow(i))}
          {formFor(form, `new:${phase ?? 'none'}`)}
        </ul>
        {!(form?.mode === 'new' && !form.parent && (form.phase ?? 'none') === (phase ?? 'none')) && (
          <button
            type="button"
            className="btn btn-ghost btn-sm add-stage"
            onClick={() => setForm({ mode: 'new', phase })}
          >
            <Plus size={15} /> {title ? `Agregar etapa en ${title.replace(/^\d+\. /, '')}` : 'Agregar etapa'}
          </button>
        )}
      </div>
    );
  }

  const ids = new Set(phases.map((f) => f.id));
  const loose = list.filter((i) => !i.phase_id || !ids.has(i.phase_id));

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
        {(isStaff || project.schedule_shared) && <PresentLink projectId={project.id} />}
      </div>

      <ProgressBar value={progress} />
      {isStaff && !hasItems && phases.length === 0 && items !== null && (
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
      {isStaff && (hasItems || phases.length > 0) && (
        <p className="muted small">
          El avance se calcula con las etapas: completada 100 %, en curso 50 %, pendiente 0 %. Una etapa con sub-etapas
          cuenta a través de ellas, y un módulo sin etapas cuenta como una etapa.
        </p>
      )}

      {items === null ? (
        !error && <p className="muted">Cargando…</p>
      ) : !isStaff ? (
        project.schedule_shared ? (
          <>
            <PhaseSteps phases={phases} items={list} />
            <Timeline items={list} phases={phases} />
          </>
        ) : (
          <p className="muted">El equipo todavía no compartió el cronograma de este proyecto.</p>
        )
      ) : (
        <>
          <PhaseSteps phases={phases} items={list} />
          {hasItems && <Timeline items={list} phases={phases} />}
          <PhaseManager phases={phases} items={list} run={run} projectId={project.id} me={me} />
          <div className="stage-editor">
            <h5 className="detail-h">Etapas</h5>
            {phases.length === 0
              ? stageGroup('none', null, list, null)
              : [
                  ...phases.map((f, n) =>
                    stageGroup(
                      f.id,
                      `${n + 1}. ${f.title}`,
                      list.filter((i) => i.phase_id === f.id),
                      f.id,
                    ),
                  ),
                  loose.length > 0 || (form?.mode === 'new' && !form.phase)
                    ? stageGroup('none', 'Sin módulo', loose, null)
                    : null,
                ]}
          </div>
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
