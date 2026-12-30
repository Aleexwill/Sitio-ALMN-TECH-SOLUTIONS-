'use client';
// Casos de prueba (pruebas de aceptación del cliente).
// - Equipo: los carga por proyecto (pasos y resultado esperado), los envía, ve los resultados
//   y devuelve a prueba los que fallaron una vez corregidos.
// - Cliente: ventana de seguimiento para ejecutarlos y registrar el resultado con comentario y capturas.
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type SyntheticEvent } from 'react';
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  ImagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Undo2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { NotifyClient } from '@/components/portal/notify-client';
import { formatDate, formatDay, listPhases, type Profile, type Project, type ProjectPhase } from '@/lib/db';
import {
  MAX_EVIDENCE,
  MAX_EVIDENCE_BYTES,
  PRIORITY_LABEL,
  RUN_RESULT_LABEL,
  TEST_STATUS_LABEL,
  caseCode,
  createTestCase,
  deleteTestCase,
  evidenceUrls,
  listTestCases,
  recordResult,
  retestCase,
  sendTestCases,
  testCounts,
  updateTestCase,
  type TestCase,
  type TestCaseFields,
  type TestResult,
  type TestRun,
  type TestStatus,
} from '@/lib/tests';

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;

export function TestStatusBadge({ status }: { status: TestStatus }) {
  return <span className={`test-status test-${status}`}>{TEST_STATUS_LABEL[status]}</span>;
}

function DueLabel({ c }: { c: Pick<TestCase, 'due_date' | 'status'> }) {
  if (!c.due_date) return null;
  const late = c.status === 'pendiente' && c.due_date < new Date().toISOString().slice(0, 10);
  return (
    <span className={late ? 'test-late' : undefined}>
      {late ? 'Venció el' : 'Probar antes del'} {formatDay(c.due_date)}
    </span>
  );
}

// ---------- Capturas ----------
function Evidence({ paths }: { paths: string[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = paths.join('|');
  useEffect(() => {
    let alive = true;
    if (key)
      evidenceUrls(key.split('|'))
        .then((u) => alive && setUrls(u))
        .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [key]);
  if (paths.length === 0) return null;
  return (
    <div className="test-evidence">
      {paths.map((p, i) =>
        urls[p] ? (
          <a key={p} href={urls[p]} target="_blank" rel="noopener noreferrer" title="Ver la captura completa">
            <img src={urls[p]} alt={`Captura ${i + 1}`} loading="lazy" />
          </a>
        ) : (
          <span key={p} className="test-evidence-loading" aria-label={`Captura ${i + 1}, cargando`} />
        ),
      )}
    </div>
  );
}

// ---------- Historial ----------
function RunHistory({ runs }: { runs: TestRun[] }) {
  if (runs.length === 0) return null;
  return (
    <ol className="test-history" aria-label="Historial del caso">
      {runs.map((r) => (
        <li key={r.id} className={`test-run test-run-${r.result}`}>
          <div className="test-run-head">
            <strong>{RUN_RESULT_LABEL[r.result]}</strong>
            <span className="muted small">
              Intento {r.round} · {formatDate(r.created_at)}{' '}
              {new Date(r.created_at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}
              {r.author && ` · ${r.author.full_name || r.author.email}`}
            </span>
          </div>
          {r.comment && <p className="test-run-comment">{r.comment}</p>}
          <Evidence paths={r.evidence} />
        </li>
      ))}
    </ol>
  );
}

function CaseBody({ c }: { c: TestCase }) {
  return (
    <div className="test-body">
      {c.preconditions && (
        <div>
          <h6>Antes de empezar</h6>
          <p className="test-text">{c.preconditions}</p>
        </div>
      )}
      <div>
        <h6>Pasos</h6>
        <ol className="test-steps">
          {c.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      </div>
      <div className="test-expected">
        <h6>Resultado esperado</h6>
        <p className="test-text">{c.expected}</p>
      </div>
    </div>
  );
}

function CaseMeta({ c }: { c: TestCase }) {
  return (
    <span className="muted small test-meta">
      {c.phase?.title && <span>Módulo: {c.phase.title}</span>}
      <span className={`test-prio test-prio-${c.priority}`}>Prioridad {PRIORITY_LABEL[c.priority].toLowerCase()}</span>
      {c.round > 1 && <span>Intento {c.round}</span>}
      <DueLabel c={c} />
    </span>
  );
}

// ---------- Equipo: casos de un proyecto ----------
export function ProjectTests({ project, me, onChanged }: { project: Project; me: Profile; onChanged?: () => void }) {
  const [cases, setCases] = useState<TestCase[] | null>(null);
  const [phases, setPhases] = useState<ProjectPhase[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [retesting, setRetesting] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notify, setNotify] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, f] = await Promise.all([listTestCases([project.id]), listPhases([project.id])]);
      setCases(list);
      setPhases(f);
      onChanged?.();
    } catch (e) {
      setMsg({ kind: 'error', text: errText(e, 'No pudimos cargar los casos de prueba.') });
    }
  }, [project.id, onChanged]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      await load();
      if (ok) setMsg({ kind: 'ok', text: ok });
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: errText(e, 'No pudimos guardar el cambio.') });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const n = testCounts(cases ?? []);
  const toFix = (cases ?? []).filter((c) => c.status === 'fallido' || c.status === 'bloqueado').length;

  async function send() {
    if (!window.confirm(`¿Enviar ${n.borrador} caso${n.borrador === 1 ? '' : 's'} al cliente para que los pruebe?`))
      return;
    const ok = await run(async () => {
      await sendTestCases(project.id);
    }, 'Casos enviados. Ya los ve en su portal, en la pestaña Pruebas. Avísale por email o WhatsApp.');
    if (ok) setNotify(true);
  }

  return (
    <section className="tests" aria-labelledby={`tests-${project.id}`}>
      <div className="tests-head">
        <h4 id={`tests-${project.id}`}>
          <FlaskConical size={16} aria-hidden /> Casos de prueba
        </h4>
        {cases && cases.length > 0 && (
          <span className="muted small">
            {n.aprobado} aprobado{n.aprobado === 1 ? '' : 's'} · {n.pendiente} por probar
            {toFix > 0 && <strong className="test-tofix"> · {toFix} para corregir</strong>}
            {n.borrador > 0 && ` · ${n.borrador} borrador${n.borrador === 1 ? '' : 'es'}`}
          </span>
        )}
        <span className="tests-actions">
          {n.borrador > 0 && (
            <button type="button" className="btn btn-primary btn-xs" disabled={busy} onClick={() => void send()}>
              <Send size={14} /> Enviar {n.borrador} al cliente
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            disabled={editing === 'nuevo'}
            onClick={() => setEditing('nuevo')}
          >
            <Plus size={14} /> Nuevo caso
          </button>
        </span>
      </div>

      {msg && (
        <p className={`form-msg form-msg-${msg.kind}`} role="status">
          {msg.text}
        </p>
      )}
      {n.pendiente > 0 && project.client && (
        <div className={`quote-notify ${notify ? 'is-highlight' : ''}`}>
          <span className="muted small">
            {n.pendiente} caso{n.pendiente === 1 ? '' : 's'} esperando al cliente. Avisarle:
          </span>
          <NotifyClient project={project} kind="pruebas" id={project.id} />
        </div>
      )}

      {editing === 'nuevo' && (
        <TestCaseForm
          phases={phases}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={(f) =>
            void run(async () => {
              await createTestCase(project.id, me.id, f);
              setEditing(null);
            }, 'Caso agregado como borrador. Cuando estén listos, envíalos al cliente.')
          }
        />
      )}

      {cases === null ? (
        <p className="muted small">Cargando…</p>
      ) : cases.length === 0 ? (
        editing !== 'nuevo' && (
          <p className="muted small">
            Todavía no hay casos. Agrega los que el cliente tiene que probar: pasos a seguir y el resultado esperado.
          </p>
        )
      ) : (
        <ul className="test-list">
          {cases.map((c) => {
            const last = [...c.runs].reverse().find((r) => r.round === c.round && r.result !== 'corregido');
            return (
              <li key={c.id} className={`test-item test-item-${c.status}`}>
                {editing === c.id ? (
                  <TestCaseForm
                    c={c}
                    phases={phases}
                    busy={busy}
                    onCancel={() => setEditing(null)}
                    onSave={(f) =>
                      void run(async () => {
                        await updateTestCase(c.id, f);
                        setEditing(null);
                      }, 'Caso guardado.')
                    }
                  />
                ) : (
                  <>
                    <div className="test-row">
                      <button
                        type="button"
                        className="test-toggle"
                        aria-expanded={open === c.id}
                        onClick={() => setOpen(open === c.id ? null : c.id)}
                      >
                        <code>{caseCode(c.number)}</code>
                        <span className="test-title">
                          <strong>{c.title}</strong>
                          <CaseMeta c={c} />
                        </span>
                        {open === c.id ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </button>
                      <TestStatusBadge status={c.status} />
                      <span className="quote-tools">
                        {(c.status === 'fallido' || c.status === 'bloqueado') && (
                          <button
                            type="button"
                            className="btn btn-primary btn-xs"
                            disabled={busy}
                            onClick={() => {
                              setRetesting(c.id);
                              setOpen(c.id);
                            }}
                          >
                            <Wrench size={14} /> Corregido
                          </button>
                        )}
                        {c.status === 'aprobado' && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-edit"
                            aria-label={`Reabrir ${caseCode(c.number)} para volver a probarlo`}
                            title="Reabrir para volver a probar"
                            disabled={busy}
                            onClick={() => {
                              setRetesting(c.id);
                              setOpen(c.id);
                            }}
                          >
                            <RotateCcw size={15} />
                          </button>
                        )}
                        {c.status === 'pendiente' && c.runs.length === 0 && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-edit"
                            aria-label={`Retirar ${caseCode(c.number)} y volverlo a borrador`}
                            title="Retirar (vuelve a borrador)"
                            disabled={busy}
                            onClick={() => void run(() => updateTestCase(c.id, { status: 'borrador' }))}
                          >
                            <Undo2 size={15} />
                          </button>
                        )}
                        {(c.status === 'borrador' || c.status === 'pendiente') && (
                          <button
                            type="button"
                            className="icon-btn icon-btn-edit"
                            aria-label={`Editar ${caseCode(c.number)}`}
                            title="Editar"
                            disabled={busy}
                            onClick={() => setEditing(c.id)}
                          >
                            <Pencil size={15} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Borrar ${caseCode(c.number)}`}
                          title="Borrar"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(`¿Borrar ${caseCode(c.number)} «${c.title}» y su historial?`))
                              void run(() => deleteTestCase(c), 'Caso borrado.');
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </span>
                    </div>
                    {last && open !== c.id && (last.result === 'fallido' || last.result === 'bloqueado') && (
                      <p className="test-last">
                        <strong>{RUN_RESULT_LABEL[last.result]}:</strong> {last.comment}
                        {last.evidence.length > 0 &&
                          ` (${last.evidence.length} captura${last.evidence.length === 1 ? '' : 's'})`}
                      </p>
                    )}
                    {open === c.id && (
                      <div className="test-detail">
                        <CaseBody c={c} />
                        <RunHistory runs={c.runs} />
                        {retesting === c.id && (
                          <RetestForm
                            approved={c.status === 'aprobado'}
                            busy={busy}
                            onCancel={() => setRetesting(null)}
                            onSave={(comment) =>
                              void run(async () => {
                                await retestCase(c.id, comment);
                                setRetesting(null);
                                setNotify(true);
                              }, 'Listo: el caso volvió al cliente para que lo pruebe de nuevo. Avísale por email o WhatsApp.')
                            }
                          />
                        )}
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RetestForm({
  approved,
  busy,
  onSave,
  onCancel,
}: {
  approved: boolean;
  busy: boolean;
  onSave: (comment: string) => void;
  onCancel: () => void;
}) {
  const [comment, setComment] = useState('');
  return (
    <div className="test-retest card">
      <label className="field">
        <span>
          {approved ? '¿Por qué hay que volver a probarlo? (opcional)' : '¿Qué se corrigió? (lo verá el cliente)'}
        </span>
        <textarea
          rows={2}
          maxLength={4000}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={
            approved ? 'Ej.: cambiamos el cálculo del total' : 'Ej.: corregimos el error al guardar la factura'
          }
        />
      </label>
      <div className="form-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancelar
        </button>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => onSave(comment.trim())}>
          <RotateCcw size={14} /> Devolver al cliente para probar
        </button>
      </div>
    </div>
  );
}

function TestCaseForm({
  c,
  phases,
  busy,
  onSave,
  onCancel,
}: {
  c?: TestCase;
  phases: ProjectPhase[];
  busy: boolean;
  onSave: (f: TestCaseFields) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState('');

  function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => {
      const v = f.get(k);
      return typeof v === 'string' ? v.trim() : '';
    };
    const steps = get('steps')
      .split('\n')
      .map((s) => s.replace(/^\s*(\d+[.)-]|[-•*])\s*/, '').trim())
      .filter(Boolean);
    if (get('title').length < 3) return setError('Escribe un título para el caso (al menos 3 letras).');
    if (steps.length === 0) return setError('Escribe al menos un paso, uno por línea.');
    if (steps.length > 30) return setError('Usa hasta 30 pasos.');
    if (steps.some((s) => s.length > 500)) return setError('Cada paso puede tener hasta 500 caracteres.');
    if (get('expected').length < 3) return setError('Escribe el resultado esperado.');
    setError('');
    onSave({
      title: get('title'),
      phase_id: get('phase_id') || null,
      priority: (get('priority') || 'media') as TestCaseFields['priority'],
      due_date: get('due_date') || null,
      preconditions: get('preconditions'),
      steps,
      expected: get('expected'),
    });
  }

  return (
    <form className="card form-grid test-form" onSubmit={submit}>
      <label className="field span-2">
        <span>Título del caso</span>
        <input
          name="title"
          required
          minLength={3}
          maxLength={200}
          defaultValue={c?.title}
          placeholder="Ej.: Emitir una factura con descuento"
        />
      </label>
      <label className="field">
        <span>Módulo (opcional)</span>
        <select name="phase_id" defaultValue={c?.phase_id ?? ''}>
          <option value="">Sin módulo</option>
          {phases.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      <div className="test-form-row">
        <label className="field">
          <span>Prioridad</span>
          <select name="priority" defaultValue={c?.priority ?? 'media'}>
            <option value="alta">Alta</option>
            <option value="media">Media</option>
            <option value="baja">Baja</option>
          </select>
        </label>
        <label className="field">
          <span>Probar antes del (opcional)</span>
          <input type="date" name="due_date" defaultValue={c?.due_date ?? ''} />
        </label>
      </div>
      <label className="field span-2">
        <span>Antes de empezar (opcional)</span>
        <textarea
          name="preconditions"
          rows={2}
          maxLength={2000}
          defaultValue={c?.preconditions}
          placeholder="Ej.: Ingresar con el usuario de prueba y tener al menos un cliente cargado"
        />
      </label>
      <label className="field span-2">
        <span>Pasos (uno por línea)</span>
        <textarea
          name="steps"
          rows={5}
          defaultValue={c?.steps.join('\n')}
          placeholder={
            'Entrar a Ventas → Nueva factura\nElegir un cliente y agregar dos productos\nAplicar un descuento del 10 %\nTocar «Emitir»'
          }
        />
      </label>
      <label className="field span-2">
        <span>Resultado esperado</span>
        <textarea
          name="expected"
          rows={2}
          maxLength={2000}
          defaultValue={c?.expected}
          placeholder="Ej.: La factura se emite con el descuento aplicado y se puede descargar en PDF"
        />
      </label>
      <div className="span-2 form-actions">
        {error && (
          <span className="form-msg form-msg-error" role="alert">
            {error}
          </span>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? 'Guardando…' : c ? 'Guardar caso' : 'Agregar caso'}
        </button>
      </div>
    </form>
  );
}

// ---------- Equipo: pestaña Pruebas (todos los proyectos) ----------
type Filter = 'corregir' | 'pendiente' | 'aprobado' | 'todos';
const ADMIN_FILTERS: { id: Filter; label: string }[] = [
  { id: 'corregir', label: 'Para corregir' },
  { id: 'pendiente', label: 'Por probar' },
  { id: 'aprobado', label: 'Aprobados' },
  { id: 'todos', label: 'Todos' },
];
const matches = (c: TestCase, f: Filter) =>
  f === 'todos' || (f === 'corregir' ? c.status === 'fallido' || c.status === 'bloqueado' : c.status === f);

export function AdminTests({ projects, me }: { projects: Project[]; me: Profile }) {
  const [cases, setCases] = useState<TestCase[] | null>(null);
  const [projectId, setProjectId] = useState('');
  const [filter, setFilter] = useState<Filter>('corregir');
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const ids = projects.map((p) => p.id).join(',');

  useEffect(() => {
    let alive = true;
    listTestCases(ids ? ids.split(',') : [])
      .then((c) => alive && setCases(c))
      .catch((e) => alive && setError(errText(e, 'No pudimos cargar los casos.')));
    return () => {
      alive = false;
    };
  }, [ids, version]);

  const project = projects.find((p) => p.id === projectId) ?? null;
  const title = (id: string) => projects.find((p) => p.id === id)?.title ?? '';
  const shown = (cases ?? []).filter((c) => matches(c, filter));
  const n = testCounts(cases ?? []);

  return (
    <section className="admin-quotes">
      <div className="card admin-quotes-pick">
        <label className="field">
          <span>Proyecto</span>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Elige un proyecto para cargar o gestionar sus casos de prueba…</option>
            {projects
              .filter((p) => p.status !== 'cancelado')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                  {p.client ? ` · ${p.client.company || p.client.full_name || p.client.email}` : ''}
                </option>
              ))}
          </select>
        </label>
        {project ? (
          <ProjectTests key={project.id} project={project} me={me} onChanged={refresh} />
        ) : (
          <p className="muted small">
            Elige un proyecto para cargar casos. El cliente los ejecuta desde su portal (pestaña Pruebas) y registra el
            resultado con comentario y capturas. También están en el detalle de cada proyecto.
          </p>
        )}
      </div>

      <div className="admin-quotes-head">
        <h3 className="panel-h">Seguimiento de pruebas</h3>
        {cases && (
          <span className="muted small">
            {n.fallido + n.bloqueado} para corregir · {n.pendiente} por probar · {n.aprobado} aprobados
          </span>
        )}
      </div>
      <div className="filter-chips" role="group" aria-label="Filtrar casos">
        {ADMIN_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`chip ${filter === f.id ? 'is-active' : ''}`}
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>
      {error && <p className="form-msg form-msg-error">{error}</p>}
      {cases === null ? (
        <p className="muted">Cargando…</p>
      ) : shown.length === 0 ? (
        <p className="empty">
          {cases.length === 0
            ? 'Todavía no hay casos de prueba. Elige un proyecto arriba y toca «Nuevo caso».'
            : filter === 'corregir'
              ? 'No hay casos con fallas: todo lo probado funcionó.'
              : 'No hay casos con este estado.'}
        </p>
      ) : (
        <ul className="quote-list">
          {shown.map((c) => {
            const last = [...c.runs].reverse().find((r) => r.result !== 'corregido' && r.result !== 'reabierto');
            return (
              <li key={c.id}>
                <div className="quote-row">
                  <div className="quote-main">
                    <strong>
                      {caseCode(c.number)} · {c.title}
                    </strong>
                    <span className="muted small">
                      {title(c.project_id)}
                      {c.phase?.title && ` · ${c.phase.title}`}
                      {c.round > 1 && ` · intento ${c.round}`}
                      {last && (c.status === 'fallido' || c.status === 'bloqueado') && ` · “${last.comment}”`}
                    </span>
                  </div>
                  <TestStatusBadge status={c.status} />
                  <div className="quote-tools">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => {
                        setProjectId(c.project_id);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                    >
                      <Pencil size={14} /> Gestionar
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------- Cliente: ventana de seguimiento ----------
type ClientFilter = 'pendiente' | 'con-falla' | 'aprobado' | 'todos';
const CLIENT_FILTERS: { id: ClientFilter; label: string }[] = [
  { id: 'pendiente', label: 'Por probar' },
  { id: 'con-falla', label: 'Con falla' },
  { id: 'aprobado', label: 'Aprobados' },
  { id: 'todos', label: 'Todos' },
];

export function ClientTests({ projects }: { projects: Project[] }) {
  const [cases, setCases] = useState<TestCase[] | null>(null);
  const [filter, setFilter] = useState<ClientFilter>('pendiente');
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const ids = projects.map((p) => p.id).join(',');

  const load = useCallback(async () => {
    try {
      setCases(await listTestCases(ids ? ids.split(',') : []));
    } catch (e) {
      setError(errText(e, 'No pudimos cargar tus casos de prueba.'));
    }
  }, [ids]);

  useEffect(() => {
    void load();
  }, [load]);

  const n = testCounts(cases ?? []);
  const visible = useMemo(
    () =>
      (cases ?? []).filter((c) =>
        filter === 'todos'
          ? true
          : filter === 'con-falla'
            ? c.status === 'fallido' || c.status === 'bloqueado'
            : c.status === filter,
      ),
    [cases, filter],
  );
  const byProject = projects
    .map((p) => ({ p, list: visible.filter((c) => c.project_id === p.id) }))
    .filter((g) => g.list.length > 0);
  const progress = n.total ? Math.round((n.aprobado / n.total) * 100) : 0;

  if (cases === null)
    return error ? <p className="form-msg form-msg-error">{error}</p> : <p className="muted">Cargando…</p>;
  if (n.total === 0)
    return (
      <p className="empty">
        Todavía no tienes casos de prueba. Cuando el equipo te pida probar algo, lo vas a ver acá con los pasos a
        seguir.
      </p>
    );

  return (
    <section className="client-tests">
      <div className="tests-summary card">
        <div>
          <strong className="tests-big">{n.pendiente}</strong>
          <span className="muted small">por probar</span>
        </div>
        <div>
          <strong className="tests-big test-fail-text">{n.fallido + n.bloqueado}</strong>
          <span className="muted small">con falla (en corrección)</span>
        </div>
        <div>
          <strong className="tests-big test-ok-text">{n.aprobado}</strong>
          <span className="muted small">aprobados</span>
        </div>
        <div className="tests-progress">
          <span className="muted small">
            Avance de las pruebas: {n.aprobado} de {n.total} ({progress}%)
          </span>
          <span className="progress-track" aria-hidden>
            <span className="progress-fill" style={{ width: `${progress}%` }} />
          </span>
        </div>
      </div>
      <p className="muted small">
        Sigue los pasos de cada caso y cuéntanos cómo te fue. Si algo no funciona, marca «Falló» y adjunta una captura:
        el equipo lo corrige y te lo devuelve para que lo pruebes otra vez.
      </p>

      <div className="filter-chips" role="group" aria-label="Filtrar casos">
        {CLIENT_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`chip ${filter === f.id ? 'is-active' : ''}`}
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
            {f.id === 'pendiente' && n.pendiente > 0 && <span className="count">{n.pendiente}</span>}
          </button>
        ))}
      </div>
      {notice && (
        <p className="form-msg form-msg-ok" role="status">
          {notice}
        </p>
      )}
      {error && <p className="form-msg form-msg-error">{error}</p>}

      {byProject.length === 0 ? (
        <p className="empty">
          {filter === 'pendiente'
            ? '¡Al día! No tienes casos por probar.'
            : filter === 'con-falla'
              ? 'No hay casos con falla.'
              : 'No hay casos con este estado.'}
        </p>
      ) : (
        byProject.map(({ p, list }) => (
          <div key={p.id} className="tests-group">
            <h4 className="tests-group-title">{p.title}</h4>
            <ul className="test-list">
              {list.map((c) => (
                <li key={c.id} className={`test-item test-item-${c.status}`}>
                  <div className="test-row">
                    <button
                      type="button"
                      className="test-toggle"
                      aria-expanded={open === c.id}
                      onClick={() => setOpen(open === c.id ? null : c.id)}
                    >
                      <code>{caseCode(c.number)}</code>
                      <span className="test-title">
                        <strong>{c.title}</strong>
                        <CaseMeta c={c} />
                      </span>
                      {open === c.id ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </button>
                    <TestStatusBadge status={c.status} />
                    {c.status === 'pendiente' && open !== c.id && (
                      <button type="button" className="btn btn-primary btn-xs" onClick={() => setOpen(c.id)}>
                        Probar
                      </button>
                    )}
                  </div>
                  {open === c.id && (
                    <div className="test-detail">
                      {c.round > 1 && c.status === 'pendiente' && (
                        <p className="test-retest-note">
                          El equipo lo corrigió: pruébalo otra vez.
                          {(() => {
                            const fix = [...c.runs]
                              .reverse()
                              .find((r) => r.result === 'corregido' || r.result === 'reabierto');
                            return fix?.comment ? ` «${fix.comment}»` : '';
                          })()}
                        </p>
                      )}
                      <CaseBody c={c} />
                      {c.status === 'pendiente' && (
                        <ResultForm
                          c={c}
                          onDone={async (text) => {
                            setNotice(text);
                            setOpen(null);
                            await load();
                          }}
                        />
                      )}
                      {(c.status === 'fallido' || c.status === 'bloqueado') && (
                        <p className="muted small">
                          El equipo está revisando lo que reportaste. Te avisaremos cuando esté corregido.
                        </p>
                      )}
                      <RunHistory runs={c.runs} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

const RESULT_OPTIONS: { id: TestResult; label: string; hint: string; icon: typeof CheckCircle2 }[] = [
  { id: 'aprobado', label: 'Funcionó', hint: 'Obtuve el resultado esperado', icon: CheckCircle2 },
  { id: 'fallido', label: 'Falló', hint: 'El resultado no fue el esperado o apareció un error', icon: XCircle },
  { id: 'bloqueado', label: 'No pude probarlo', hint: 'Algo me impidió seguir los pasos', icon: Ban },
];

function ResultForm({ c, onDone }: { c: TestCase; onDone: (message: string) => Promise<void> }) {
  const [result, setResult] = useState<TestResult | null>(null);
  const [comment, setComment] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);

  function addFiles(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    const bad = picked.find((f) => !/^image\/(png|jpeg|webp|gif)$/.test(f.type));
    if (bad) return setError(`«${bad.name}» no es una imagen (PNG, JPG, WEBP o GIF).`);
    const big = picked.find((f) => f.size > MAX_EVIDENCE_BYTES);
    if (big) return setError(`«${big.name}» pesa más de 5 MB.`);
    const next = [...files, ...picked];
    if (next.length > MAX_EVIDENCE) return setError(`Puedes adjuntar hasta ${MAX_EVIDENCE} capturas.`);
    setError('');
    setFiles(next);
  }

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!result) return setError('Elige cómo te fue.');
    if (result !== 'aprobado' && comment.trim().length < 5)
      return setError(
        result === 'fallido' ? 'Cuéntanos qué pasó: qué hiciste y qué viste.' : 'Cuéntanos qué te impidió probarlo.',
      );
    setError('');
    setSaving(true);
    try {
      await recordResult(c, result, comment.trim(), files);
      await onDone(
        result === 'aprobado'
          ? `¡Gracias! Marcaste ${caseCode(c.number)} como aprobado.`
          : `Gracias por avisar. Le enviamos tu reporte de ${caseCode(c.number)} al equipo; te avisaremos cuando esté corregido.`,
      );
    } catch (err) {
      setError(errText(err, 'No pudimos guardar el resultado. Prueba de nuevo.'));
      setSaving(false);
    }
  }

  return (
    <form className="test-result card" onSubmit={submit}>
      <h6>¿Cómo te fue?</h6>
      <div className="test-result-options" role="radiogroup" aria-label="Resultado de la prueba">
        {RESULT_OPTIONS.map((o) => {
          const Icon = o.icon;
          return (
            <label
              key={o.id}
              className={`test-result-option test-result-${o.id} ${result === o.id ? 'is-active' : ''}`}
            >
              <input
                type="radio"
                name={`resultado-${c.id}`}
                value={o.id}
                checked={result === o.id}
                onChange={() => setResult(o.id)}
              />
              <Icon size={18} aria-hidden />
              <span>
                <strong>{o.label}</strong>
                <small>{o.hint}</small>
              </span>
            </label>
          );
        })}
      </div>
      {result && (
        <>
          <label className="field">
            <span>{result === 'aprobado' ? 'Comentario (opcional)' : '¿Qué pasó?'}</span>
            <textarea
              rows={3}
              maxLength={4000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={
                result === 'aprobado'
                  ? 'Algo que quieras comentar'
                  : result === 'fallido'
                    ? 'Ej.: En el paso 4 apareció «Error al guardar» y la factura no se emitió'
                    : 'Ej.: No tengo un usuario con permisos para entrar a Ventas'
              }
            />
          </label>
          <div className="test-files">
            <label className="btn btn-ghost btn-xs test-file-btn">
              <ImagePlus size={14} /> Adjuntar capturas
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={addFiles} />
            </label>
            <span className="muted small">Hasta {MAX_EVIDENCE} imágenes de 5 MB.</span>
            {previews.length > 0 && (
              <div className="test-evidence">
                {previews.map((u, i) => (
                  <span key={u} className="test-preview">
                    <img src={u} alt={`Captura ${i + 1} para adjuntar`} />
                    <button
                      type="button"
                      className="test-preview-remove"
                      aria-label={`Quitar la captura ${i + 1}`}
                      onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </>
      )}
      <div className="form-actions">
        {error && (
          <span className="form-msg form-msg-error" role="alert">
            {error}
          </span>
        )}
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !result}>
          {saving ? 'Enviando…' : 'Enviar resultado'}
        </button>
      </div>
    </form>
  );
}
