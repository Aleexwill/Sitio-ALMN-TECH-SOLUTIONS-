'use client';
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Ban,
  Copy,
  ExternalLink,
  FileSignature,
  Layers,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Wand2,
  CalendarDays,
} from 'lucide-react';
import { Timeline } from '@/components/portal/schedule';
import { NotifyClient } from '@/components/portal/notify-client';
import {
  formatDay,
  getDefaultCurrency,
  listPhases,
  listSchedule,
  type Profile,
  type Project,
  type ProjectPhase,
  type ScheduleItem,
} from '@/lib/db';
import {
  DEFAULT_TERMS,
  QUOTE_TEMPLATES,
  buildQuote,
  inDays,
  nextMonday,
  type AssistantModule,
} from '@/lib/quote-assistant';
import { CURRENCIES, CURRENCY_LABEL, currencyDecimals, formatMoney } from '@/lib/billing';
import { listServices, type Service } from '@/lib/services';
import { servicePrice } from '@/components/portal/services';
import {
  QUOTE_STATUS_LABEL,
  createQuote,
  deleteQuote,
  duplicateQuote,
  isExpired,
  listQuotes,
  quoteNumber,
  quoteTotals,
  saveQuoteItems,
  saveQuoteStages,
  setQuoteStatus,
  updateQuote,
  type Quote,
  type QuoteItemFields,
  type QuoteStage,
  type QuoteStageFields,
  type QuoteStatus,
} from '@/lib/quotes';

export function QuoteStatusBadge({ status, expired = false }: { status: QuoteStatus; expired?: boolean }) {
  return (
    <span className={`quote-status quote-${expired ? 'vencido' : status}`}>
      {expired ? 'Vencido' : QUOTE_STATUS_LABEL[status]}
    </span>
  );
}

/** Convierte el cronograma propuesto al formato del Gantt del proyecto (solo lectura). */
export function quoteScheduleView(
  stages: Pick<QuoteStage, 'phase_title' | 'title' | 'detail' | 'start_date' | 'end_date'>[],
) {
  const names = [...new Set(stages.map((s) => s.phase_title.trim()).filter(Boolean))];
  const phases: ProjectPhase[] = names.map((title, position) => ({
    id: `m${position}`,
    project_id: 'q',
    title,
    description: '',
    position,
    status: 'pendiente',
    started_on: null,
    completed_on: null,
  }));
  const items: ScheduleItem[] = stages.map((s, position) => ({
    id: `s${position}`,
    project_id: 'q',
    title: s.title,
    description: s.detail,
    start_date: s.start_date,
    end_date: s.end_date ?? s.start_date,
    status: 'pendiente',
    position,
    phase_id: s.phase_title.trim() ? `m${names.indexOf(s.phase_title.trim())}` : null,
    parent_id: null,
  }));
  return { items, phases };
}

const quoteUrl = (id: string) => `/presupuesto?id=${encodeURIComponent(id)}`;
const stepFor = (currency: string) => (currencyDecimals(currency) === 0 ? '1' : '0.01');
/** Tarifa por hora sugerida en el asistente según la moneda. */
const DEFAULT_RATE: Record<string, string> = { USD: '25', PYG: '180000', EUR: '25' };
const defaultRate = (currency: string) => DEFAULT_RATE[currency] ?? '';

// Cotización entre dos monedas, escrita como «1 <moneda fuerte> = X <moneda débil>» (ej. 1 USD = 7.300 Gs.).
type Conversion = { from: string; to: string; rate: string };
const strongFirst = (c: Conversion) =>
  currencyDecimals(c.from) === 0 && currencyDecimals(c.to) > 0 ? [c.to, c.from] : [c.from, c.to];
const rateKey = (c: Conversion) => `almn-cotizacion-${strongFirst(c).join('-')}`;
function savedRate(c: Omit<Conversion, 'rate'>) {
  try {
    return localStorage.getItem(rateKey({ ...c, rate: '' })) ?? '';
  } catch {
    return '';
  }
}
function convertAmount(amount: number, c: Conversion) {
  const r = Number(c.rate.replace(/\./g, '').replace(',', '.'));
  const [strong] = strongFirst(c);
  const value = strong === c.from ? amount * r : amount / r;
  const f = 10 ** currencyDecimals(c.to);
  return Math.round(value * f) / f;
}

// ---------- Equipo: presupuestos del proyecto ----------
export function ProjectQuotes({ project, me, onChanged }: { project: Project; me: Profile; onChanged?: () => void }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setQuotes(await listQuotes([project.id]));
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar los presupuestos.');
    }
  }, [project.id, onChanged]);

  useEffect(() => {
    void load();
  }, [load]);

  if (me.role !== 'admin') return null;

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos guardar el cambio.');
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    await run(async () => {
      const currency = await getDefaultCurrency();
      const id = await createQuote(project.id, me.id, { title: `Presupuesto · ${project.title}`, currency });
      setEditing(id);
    });
  }

  const current = quotes?.find((q) => q.id === editing) ?? null;

  return (
    <section className="quotes" aria-labelledby={`quotes-${project.id}`}>
      <div className="quotes-head">
        <h4 className="detail-h" id={`quotes-${project.id}`}>
          <FileSignature size={16} aria-hidden /> Presupuestos
        </h4>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => void create()} disabled={busy}>
          <Plus size={14} /> Nuevo presupuesto
        </button>
      </div>
      <p className="muted small">
        Arma el presupuesto, envíalo y el cliente lo aprueba con su firma digital desde el portal. Una vez firmado queda
        bloqueado.
      </p>

      {quotes === null ? (
        <p className="muted">Cargando…</p>
      ) : quotes.length === 0 ? (
        <p className="empty">Todavía no hay presupuestos en este proyecto.</p>
      ) : (
        <ul className="quote-list">
          {quotes.map((q) => {
            const t = quoteTotals(q);
            const expired = isExpired(q);
            return (
              <li key={q.id} className={editing === q.id ? 'is-open' : ''}>
                <div className="quote-row">
                  <div className="quote-main">
                    <strong>
                      {quoteNumber(q.number)} · {q.title}
                    </strong>
                    <span className="muted small">
                      {formatMoney(t.total, q.currency)} · {q.items.length} ítem{q.items.length === 1 ? '' : 's'}
                      {q.valid_until && ` · válido hasta ${formatDay(q.valid_until)}`}
                      {q.status === 'aprobado' && q.signer_name && ` · firmado por ${q.signer_name}`}
                    </span>
                    {q.status === 'rechazado' && q.reject_reason && (
                      <span className="quote-reason">Motivo: “{q.reject_reason}”</span>
                    )}
                  </div>
                  <QuoteStatusBadge status={q.status} expired={expired} />
                  <div className="quote-tools">
                    {q.status === 'borrador' && (
                      <>
                        <button
                          type="button"
                          className="icon-btn icon-btn-edit"
                          onClick={() => setEditing(editing === q.id ? null : q.id)}
                          aria-label={`Editar ${quoteNumber(q.number)}`}
                          title="Editar"
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-xs"
                          disabled={busy || q.items.length === 0}
                          title={q.items.length === 0 ? 'Agrega al menos un ítem' : 'El cliente podrá verlo y firmarlo'}
                          onClick={() => {
                            if (
                              window.confirm(
                                `¿Enviar ${quoteNumber(q.number)} al cliente? Ya no podrás editarlo salvo que lo retires.`,
                              )
                            )
                              void run(async () => {
                                await setQuoteStatus(q.id, 'enviado');
                                setEditing(null);
                              });
                          }}
                        >
                          <Send size={14} /> Enviar al cliente
                        </button>
                      </>
                    )}
                    {q.status === 'enviado' && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={busy}
                        title="Vuelve a borrador para corregirlo; el cliente deja de verlo"
                        onClick={() => void run(() => setQuoteStatus(q.id, 'borrador'))}
                      >
                        <RotateCcw size={14} /> Retirar y editar
                      </button>
                    )}
                    <a className="btn btn-ghost btn-xs" href={quoteUrl(q.id)} target="_blank" rel="noopener">
                      <ExternalLink size={14} /> Ver / PDF
                    </a>
                    {q.status !== 'borrador' && (
                      <button
                        type="button"
                        className="icon-btn icon-btn-edit"
                        disabled={busy}
                        aria-label={`Duplicar ${quoteNumber(q.number)}`}
                        title="Duplicar como borrador nuevo (otra versión)"
                        onClick={() =>
                          void run(async () => {
                            setEditing(await duplicateQuote(q, me.id));
                          })
                        }
                      >
                        <Copy size={15} />
                      </button>
                    )}
                    {(q.status === 'enviado' || q.status === 'aprobado') && (
                      <button
                        type="button"
                        className="icon-btn icon-btn-edit"
                        disabled={busy}
                        aria-label={`Anular ${quoteNumber(q.number)}`}
                        title="Anular"
                        onClick={() => {
                          if (
                            window.confirm(
                              q.status === 'aprobado'
                                ? `${quoteNumber(q.number)} ya está firmado. ¿Anularlo de todas formas? Queda en el historial como anulado.`
                                : `¿Anular ${quoteNumber(q.number)}? El cliente ya no podrá firmarlo.`,
                            )
                          )
                            void run(() => setQuoteStatus(q.id, 'anulado'));
                        }}
                      >
                        <Ban size={15} />
                      </button>
                    )}
                    {q.status === 'borrador' && (
                      <button
                        type="button"
                        className="icon-btn"
                        disabled={busy}
                        aria-label={`Eliminar ${quoteNumber(q.number)}`}
                        title="Eliminar borrador"
                        onClick={() => {
                          if (window.confirm(`¿Eliminar el borrador ${quoteNumber(q.number)}?`))
                            void run(async () => {
                              await deleteQuote(q.id);
                              if (editing === q.id) setEditing(null);
                            });
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>
                {q.status === 'enviado' && (
                  <div className="quote-notify">
                    <span className="muted small">Avisar al cliente:</span>
                    <NotifyClient project={project} kind="presupuesto" id={q.id} label={quoteNumber(q.number)} />
                  </div>
                )}
                {editing === q.id && current && q.status === 'borrador' && (
                  <QuoteEditor
                    key={q.updated_at}
                    quote={current}
                    projectId={project.id}
                    onSaved={async () => {
                      await load();
                    }}
                    onClose={() => setEditing(null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p className="form-msg form-msg-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

type Row = QuoteItemFields & { key: string };
let rowSeq = 0;
const newRow = (fields: Partial<QuoteItemFields> = {}): Row => ({
  key: `r${++rowSeq}`,
  description: '',
  detail: '',
  quantity: 1,
  unit: '',
  unit_price: 0,
  ...fields,
});

type StageRow = QuoteStageFields & { key: string };
const newStage = (fields: Partial<QuoteStageFields> = {}): StageRow => ({
  key: `st${++rowSeq}`,
  phase_title: '',
  title: '',
  detail: '',
  start_date: null,
  end_date: null,
  ...fields,
});

function QuoteEditor({
  quote,
  projectId,
  onSaved,
  onClose,
}: {
  quote: Quote;
  projectId: string;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const [f, setF] = useState({
    title: quote.title,
    intro: quote.intro,
    terms: quote.terms,
    currency: quote.currency,
    tax_label: quote.tax_label,
    tax_rate: String(quote.tax_rate),
    discount: String(quote.discount),
    valid_until: quote.valid_until ?? '',
  });
  const [rows, setRows] = useState<Row[]>(() => (quote.items.length ? quote.items.map((i) => newRow(i)) : [newRow()]));
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [stages, setStages] = useState<StageRow[]>(() => quote.stages.map((st) => newStage(st)));
  const [assistant, setAssistant] = useState(quote.items.length === 0);
  const [services, setServices] = useState<Service[]>([]);
  useEffect(() => {
    listServices()
      .then(setServices)
      .catch(() => undefined);
  }, []);
  const setStage = (key: string, patch: Partial<QuoteStageFields>) =>
    setStages((ss) => ss.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const moveStage = (i: number, d: number) =>
    setStages((ss) => {
      const next = [...ss];
      [next[i], next[i + d]] = [next[i + d], next[i]];
      return next;
    });

  async function fromProjectSchedule() {
    try {
      const [items, phases] = await Promise.all([listSchedule([projectId]), listPhases([projectId])]);
      const top = items.filter((i) => !i.parent_id);
      if (top.length === 0) {
        setMsg({ kind: 'error', text: 'El cronograma del proyecto todavía no tiene etapas.' });
        return;
      }
      const name = (id: string | null) => phases.find((p) => p.id === id)?.title ?? '';
      const order = (i: ScheduleItem) => phases.findIndex((p) => p.id === i.phase_id);
      setStages(
        [...top]
          .sort((a, b) => order(a) - order(b) || a.position - b.position)
          .map((i) =>
            newStage({
              phase_title: name(i.phase_id),
              title: i.title,
              detail: i.description,
              start_date: i.start_date,
              end_date: i.end_date,
            }),
          ),
      );
      setMsg(null);
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'No pudimos leer el cronograma.' });
    }
  }

  function applyAssistant(r: ReturnType<typeof buildQuote>, intro: string, replace: boolean) {
    setRows((rs) => [...(replace ? [] : rs.filter((x) => x.description.trim())), ...r.items.map((i) => newRow(i))]);
    setStages((ss) => [...(replace ? [] : ss), ...r.stages.map((st) => newStage(st))]);
    setF((cur) => ({
      ...cur,
      intro: cur.intro || intro,
      terms: cur.terms || DEFAULT_TERMS,
      valid_until: cur.valid_until || inDays(15),
    }));
    setAssistant(false);
    setMsg({ kind: 'ok', text: 'El asistente completó el presupuesto. Revísalo, ajústalo y guárdalo.' });
  }

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const [conversion, setConversion] = useState<Conversion | null>(null);
  function changeCurrency(next: string) {
    const from = conversion?.from ?? f.currency;
    setF((cur) => ({ ...cur, currency: next }));
    const hasAmounts = rows.some((r) => Number(r.unit_price) > 0) || Number(f.discount) > 0;
    setConversion(next === from || !hasAmounts ? null : { from, to: next, rate: savedRate({ from, to: next }) });
  }
  function applyConversion() {
    if (!conversion) return;
    const r = Number(conversion.rate.replace(/\./g, '').replace(',', '.'));
    if (!(r > 0)) {
      setMsg({ kind: 'error', text: 'Escribe la cotización para convertir los montos.' });
      return;
    }
    setRows((rs) => rs.map((row) => ({ ...row, unit_price: convertAmount(Number(row.unit_price) || 0, conversion) })));
    setF((cur) => ({ ...cur, discount: String(convertAmount(Number(cur.discount) || 0, conversion)) }));
    try {
      localStorage.setItem(rateKey(conversion), conversion.rate);
    } catch {
      /* sin almacenamiento local */
    }
    const [strong, weak] = strongFirst(conversion);
    setMsg({
      kind: 'ok',
      text: `Convertimos los montos de ${conversion.from} a ${conversion.to} (1 ${strong} = ${conversion.rate} ${weak}). Revísalos y guarda el presupuesto.`,
    });
    setConversion(null);
  }
  const setRow = (key: string, patch: Partial<QuoteItemFields>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (i: number, d: number) =>
    setRows((rs) => {
      const next = [...rs];
      [next[i], next[i + d]] = [next[i + d], next[i]];
      return next;
    });

  const filled = rows.filter((r) => r.description.trim());
  const totals = quoteTotals({
    discount: Number(f.discount) || 0,
    tax_rate: Number(f.tax_rate) || 0,
    items: filled.map((r) => ({ quantity: Number(r.quantity) || 0, unit_price: Number(r.unit_price) || 0 })),
  });

  function addService(id: string) {
    const sv = services.find((x) => x.id === id);
    if (!sv) return;
    const samePrice = sv.price !== null && sv.currency === f.currency;
    setRows((rs) => [
      ...rs.filter((r) => r.description.trim()),
      newRow({
        description: sv.title,
        detail: sv.description,
        quantity: 1,
        unit: sv.price_unit,
        unit_price: samePrice ? Number(sv.price) : 0,
      }),
    ]);
    setMsg(
      sv.price !== null && !samePrice
        ? {
            kind: 'error',
            text: `El precio de referencia de «${sv.title}» está en ${sv.currency} (${servicePrice(sv)}): completa el precio en ${f.currency}.`,
          }
        : null,
    );
  }

  async function fromModules() {
    try {
      const phases = await listPhases([projectId]);
      if (phases.length === 0) {
        setMsg({ kind: 'error', text: 'Este proyecto todavía no tiene módulos en el cronograma.' });
        return;
      }
      setRows((rs) => [
        ...rs.filter((r) => r.description.trim()),
        ...phases.map((p) => newRow({ description: `Módulo ${p.title}`, detail: p.description ?? '' })),
      ]);
      setMsg(null);
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : 'No pudimos leer los módulos.' });
    }
  }

  async function save(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setMsg(null);
    const tax = Number(f.tax_rate);
    const discount = Number(f.discount);
    if (f.title.trim().length < 2) return setMsg({ kind: 'error', text: 'Ponle un título al presupuesto.' });
    if (!/^[A-Z]{3}$/.test(f.currency))
      return setMsg({ kind: 'error', text: 'La moneda debe ser un código de 3 letras, por ejemplo USD.' });
    if (!(tax >= 0 && tax <= 100)) return setMsg({ kind: 'error', text: 'El impuesto debe estar entre 0 y 100 %.' });
    if (!(discount >= 0)) return setMsg({ kind: 'error', text: 'El descuento no puede ser negativo.' });
    for (const r of filled) {
      if (!(Number(r.quantity) > 0))
        return setMsg({
          kind: 'error',
          text: `Revisa la cantidad de «${r.description.trim()}»: debe ser mayor que 0.`,
        });
      if (!(Number(r.unit_price) >= 0))
        return setMsg({ kind: 'error', text: `Revisa el precio de «${r.description.trim()}».` });
    }
    const cleanStages = stages.filter((x) => x.title.trim());
    for (const st of cleanStages) {
      if (st.title.trim().length < 2)
        return setMsg({ kind: 'error', text: 'Cada etapa del cronograma necesita un nombre.' });
      if (st.end_date && !st.start_date)
        return setMsg({ kind: 'error', text: `«${st.title.trim()}»: indica también la fecha de inicio.` });
      if (st.start_date && st.end_date && st.end_date < st.start_date)
        return setMsg({
          kind: 'error',
          text: `«${st.title.trim()}»: la fecha de fin no puede ser anterior a la de inicio.`,
        });
    }
    setSaving(true);
    try {
      await updateQuote(quote.id, {
        title: f.title.trim(),
        intro: f.intro.trim(),
        terms: f.terms.trim(),
        currency: f.currency,
        tax_label: f.tax_label.trim() || 'IVA',
        tax_rate: tax,
        discount,
        valid_until: f.valid_until || null,
      });
      await saveQuoteItems(
        quote.id,
        filled.map((r) => ({
          description: r.description.trim(),
          detail: r.detail.trim(),
          quantity: Number(r.quantity),
          unit: r.unit.trim(),
          unit_price: Number(r.unit_price),
        })),
      );
      await saveQuoteStages(
        quote.id,
        cleanStages.map((st) => ({
          phase_title: st.phase_title.trim(),
          title: st.title.trim(),
          detail: st.detail.trim(),
          start_date: st.start_date || null,
          end_date: st.end_date || st.start_date || null,
        })),
      );
      setMsg({ kind: 'ok', text: 'Presupuesto guardado.' });
      await onSaved();
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof Error ? err.message : 'No pudimos guardar el presupuesto.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="quote-editor" onSubmit={save}>
      {assistant ? (
        <QuoteAssistant
          projectId={projectId}
          currency={f.currency}
          onCurrency={changeCurrency}
          hasContent={filled.length > 0 || stages.length > 0}
          onApply={applyAssistant}
          onClose={() => setAssistant(false)}
        />
      ) : (
        <button type="button" className="btn btn-ghost btn-xs quote-assistant-open" onClick={() => setAssistant(true)}>
          <Wand2 size={14} /> Completar con el asistente
        </button>
      )}
      <div className="quote-editor-grid">
        <label className="field span-2">
          <span>Título</span>
          <input value={f.title} onChange={set('title')} required maxLength={160} />
        </label>
        <label className="field">
          <span>Válido hasta</span>
          <input type="date" value={f.valid_until} onChange={set('valid_until')} />
        </label>
        <label className="field">
          <span>Moneda</span>
          <select value={f.currency} onChange={(e) => changeCurrency(e.target.value)}>
            {[...new Set([f.currency, ...CURRENCIES])].map((c) => (
              <option key={c} value={c}>
                {CURRENCY_LABEL[c] ?? c}
              </option>
            ))}
          </select>
        </label>
        {conversion && (
          <div className="span-4 quote-convert" role="group" aria-label="Convertir montos">
            <p>
              Los precios siguen en <strong>{CURRENCY_LABEL[conversion.from] ?? conversion.from}</strong>. ¿Los
              convertimos a {CURRENCY_LABEL[conversion.to] ?? conversion.to}?
            </p>
            <label className="field quote-convert-rate">
              <span>Cotización: 1 {strongFirst(conversion)[0]} =</span>
              <span className="quote-convert-input">
                <input
                  inputMode="decimal"
                  value={conversion.rate}
                  onChange={(e) => setConversion({ ...conversion, rate: e.target.value })}
                  placeholder={strongFirst(conversion)[0] === 'USD' ? 'ej. 7300' : ''}
                />
                {strongFirst(conversion)[1]}
              </span>
            </label>
            <div className="quote-convert-actions">
              <button type="button" className="btn btn-primary btn-xs" onClick={applyConversion}>
                Convertir montos
              </button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => setConversion(null)}>
                Dejar los montos como están
              </button>
            </div>
          </div>
        )}
        <label className="field span-4">
          <span>Introducción (opcional)</span>
          <textarea
            value={f.intro}
            onChange={set('intro')}
            rows={2}
            maxLength={4000}
            placeholder="Alcance general, objetivos o lo que incluye la propuesta."
          />
        </label>
      </div>

      <div className="quote-items" role="group" aria-label="Ítems del presupuesto">
        <div className="quote-items-head" aria-hidden>
          <span>Concepto</span>
          <span>Cant.</span>
          <span>Unidad</span>
          <span>Precio unit.</span>
          <span>Importe</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div className="quote-item" key={r.key}>
            <div className="quote-item-desc">
              <input
                aria-label={`Concepto del ítem ${i + 1}`}
                value={r.description}
                onChange={(e) => setRow(r.key, { description: e.target.value })}
                placeholder="Ej. Módulo de presupuestos"
                maxLength={600}
              />
              <input
                aria-label={`Detalle del ítem ${i + 1}`}
                className="quote-item-detail"
                value={r.detail}
                onChange={(e) => setRow(r.key, { detail: e.target.value })}
                placeholder="Detalle (opcional)"
                maxLength={2000}
              />
            </div>
            <input
              aria-label={`Cantidad del ítem ${i + 1}`}
              type="number"
              min="0.01"
              step="0.01"
              inputMode="decimal"
              value={r.quantity}
              onChange={(e) => setRow(r.key, { quantity: e.target.value as unknown as number })}
            />
            <input
              aria-label={`Unidad del ítem ${i + 1}`}
              value={r.unit}
              onChange={(e) => setRow(r.key, { unit: e.target.value })}
              placeholder="h, u, mes"
              maxLength={20}
            />
            <input
              aria-label={`Precio unitario del ítem ${i + 1}`}
              type="number"
              min="0"
              step={stepFor(f.currency)}
              inputMode="decimal"
              value={r.unit_price}
              onChange={(e) => setRow(r.key, { unit_price: e.target.value as unknown as number })}
            />
            <span className="quote-item-amount">
              {formatMoney((Number(r.quantity) || 0) * (Number(r.unit_price) || 0), f.currency)}
            </span>
            <span className="quote-item-tools">
              <button
                type="button"
                className="icon-btn icon-btn-edit"
                disabled={i === 0}
                onClick={() => move(i, -1)}
                aria-label={`Subir ítem ${i + 1}`}
              >
                <ArrowUp size={14} />
              </button>
              <button
                type="button"
                className="icon-btn icon-btn-edit"
                disabled={i === rows.length - 1}
                onClick={() => move(i, 1)}
                aria-label={`Bajar ítem ${i + 1}`}
              >
                <ArrowDown size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [newRow()]))}
                aria-label={`Quitar ítem ${i + 1}`}
              >
                <Trash2 size={14} />
              </button>
            </span>
          </div>
        ))}
        <div className="quote-items-actions">
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setRows((rs) => [...rs, newRow()])}>
            <Plus size={14} /> Agregar ítem
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => void fromModules()}
            title="Agrega un ítem por cada módulo del cronograma"
          >
            <Layers size={14} /> Agregar los módulos del cronograma
          </button>
          {services.length > 0 && (
            <select
              className="quote-service-pick"
              aria-label="Agregar un servicio del catálogo"
              value=""
              onChange={(e) => addService(e.target.value)}
            >
              <option value="">+ Agregar un servicio…</option>
              {services.map((sv) => (
                <option key={sv.id} value={sv.id}>
                  {sv.title}
                  {sv.price !== null ? ` · ${servicePrice(sv)}` : ''}
                  {sv.active ? '' : ' (oculto)'}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <section className="quote-stages" aria-label="Cronograma propuesto">
        <div className="quote-stages-head">
          <h5>
            <CalendarDays size={15} aria-hidden /> Cronograma propuesto
          </h5>
          <span className="muted small">
            El cliente lo aprueba junto con el presupuesto y se copia al cronograma del proyecto.
          </span>
        </div>
        {stages.length > 0 && (
          <div className="quote-stage-rows">
            <div className="quote-stage-head" aria-hidden>
              <span>Módulo</span>
              <span>Etapa</span>
              <span>Inicio</span>
              <span>Fin</span>
              <span />
            </div>
            {stages.map((st, i) => (
              <div className="quote-stage" key={st.key}>
                <input
                  aria-label={`Módulo de la etapa ${i + 1}`}
                  value={st.phase_title}
                  onChange={(e) => setStage(st.key, { phase_title: e.target.value })}
                  placeholder="Sin módulo"
                  maxLength={120}
                  list="quote-modules"
                />
                <input
                  aria-label={`Nombre de la etapa ${i + 1}`}
                  value={st.title}
                  onChange={(e) => setStage(st.key, { title: e.target.value })}
                  placeholder="Ej. Desarrollo"
                  maxLength={160}
                />
                <input
                  aria-label={`Inicio de la etapa ${i + 1}`}
                  type="date"
                  value={st.start_date ?? ''}
                  onChange={(e) => setStage(st.key, { start_date: e.target.value || null })}
                />
                <input
                  aria-label={`Fin de la etapa ${i + 1}`}
                  type="date"
                  value={st.end_date ?? ''}
                  min={st.start_date ?? undefined}
                  onChange={(e) => setStage(st.key, { end_date: e.target.value || null })}
                />
                <span className="quote-item-tools">
                  <button
                    type="button"
                    className="icon-btn icon-btn-edit"
                    disabled={i === 0}
                    onClick={() => moveStage(i, -1)}
                    aria-label={`Subir etapa ${i + 1}`}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-edit"
                    disabled={i === stages.length - 1}
                    onClick={() => moveStage(i, 1)}
                    aria-label={`Bajar etapa ${i + 1}`}
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setStages((ss) => ss.filter((x) => x.key !== st.key))}
                    aria-label={`Quitar etapa ${i + 1}`}
                  >
                    <Trash2 size={14} />
                  </button>
                </span>
              </div>
            ))}
            <datalist id="quote-modules">
              {[...new Set(stages.map((x) => x.phase_title.trim()).filter(Boolean))].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </datalist>
          </div>
        )}
        <div className="quote-items-actions">
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => {
              const lastStage = stages[stages.length - 1];
              setStages((ss) => [...ss, newStage({ phase_title: lastStage?.phase_title ?? '' })]);
            }}
          >
            <Plus size={14} /> Agregar etapa
          </button>
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => void fromProjectSchedule()}>
            <Layers size={14} /> Copiar el cronograma actual del proyecto
          </button>
        </div>
        {stages.some((x) => x.title.trim() && x.start_date) && (
          <div className="quote-gantt-preview">
            <Timeline
              {...quoteScheduleView(
                stages.filter((x) => x.title.trim()).map((x) => ({ ...x, phase_title: x.phase_title })),
              )}
            />
          </div>
        )}
      </section>

      <div className="quote-editor-bottom">
        <label className="field quote-terms">
          <span>Condiciones (opcional)</span>
          <textarea
            value={f.terms}
            onChange={set('terms')}
            rows={4}
            maxLength={6000}
            placeholder={
              'Forma de pago: 50 % al aprobar y 50 % a la entrega.\nPlazo estimado: 8 semanas.\nIncluye 30 días de soporte.'
            }
          />
        </label>
        <div className="quote-totals-edit">
          <label className="field">
            <span>Descuento ({f.currency})</span>
            <input
              type="number"
              min="0"
              step={stepFor(f.currency)}
              inputMode="decimal"
              value={f.discount}
              onChange={set('discount')}
            />
          </label>
          <div className="quote-tax">
            <label className="field">
              <span>Impuesto</span>
              <input value={f.tax_label} onChange={set('tax_label')} maxLength={30} />
            </label>
            <label className="field">
              <span>%</span>
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                inputMode="decimal"
                value={f.tax_rate}
                onChange={set('tax_rate')}
              />
            </label>
          </div>
          <dl className="quote-sum">
            <dt>Subtotal</dt>
            <dd>{formatMoney(totals.subtotal, f.currency)}</dd>
            {totals.discount > 0 && (
              <>
                <dt>Descuento</dt>
                <dd>− {formatMoney(totals.discount, f.currency)}</dd>
              </>
            )}
            {totals.tax > 0 && (
              <>
                <dt>
                  {f.tax_label || 'IVA'} {Number(f.tax_rate)} %
                </dt>
                <dd>{formatMoney(totals.tax, f.currency)}</dd>
              </>
            )}
            <dt className="quote-sum-total">Total</dt>
            <dd className="quote-sum-total">{formatMoney(totals.total, f.currency)}</dd>
          </dl>
        </div>
      </div>

      <div className="form-actions">
        {msg && (
          <span className={`form-msg form-msg-${msg.kind}`} role="status">
            {msg.text}
          </span>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Cerrar
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
          {saving ? 'Guardando…' : 'Guardar presupuesto'}
        </button>
      </div>
    </form>
  );
}

// ---------- Asistente ----------
type ModuleRow = AssistantModule & { key: string; on: boolean };
const toRows = (list: AssistantModule[]): ModuleRow[] =>
  list.map((m, i) => ({ ...m, key: `${m.title}-${i}`, on: m.on ?? false }));

function QuoteAssistant({
  projectId,
  currency,
  onCurrency,
  hasContent,
  onApply,
  onClose,
}: {
  projectId: string;
  currency: string;
  onCurrency: (currency: string) => void;
  hasContent: boolean;
  onApply: (r: ReturnType<typeof buildQuote>, intro: string, replace: boolean) => void;
  onClose: () => void;
}) {
  const [template, setTemplate] = useState(QUOTE_TEMPLATES[0].id);
  const [mods, setMods] = useState<ModuleRow[]>(() => toRows(QUOTE_TEMPLATES[0].modules));
  const [rate, setRate] = useState(() => defaultRate(currency) || '25');

  function changeCurrency(next: string) {
    // Si la tarifa era la sugerida para la moneda anterior, se cambia por la sugerida para la nueva.
    if (!rate || rate === defaultRate(currency)) setRate(defaultRate(next));
    onCurrency(next);
  }
  const [weekly, setWeekly] = useState('30');
  const [start, setStart] = useState(nextMonday());
  const [breakdown, setBreakdown] = useState(true);
  const [replace, setReplace] = useState(true);
  const [note, setNote] = useState('');
  const [custom, setCustom] = useState('');

  async function pick(id: string) {
    setTemplate(id);
    setNote('');
    if (id === 'proyecto') {
      try {
        const phases = await listPhases([projectId]);
        if (phases.length === 0) {
          setMods([]);
          setNote(
            'Este proyecto todavía no tiene módulos en el cronograma. Elige una plantilla o agrega módulos abajo.',
          );
          return;
        }
        setMods(toRows(phases.map((p) => ({ title: p.title, hours: 40, detail: p.description, on: true }))));
      } catch {
        setNote('No pudimos leer los módulos del proyecto.');
      }
      return;
    }
    setMods(toRows(QUOTE_TEMPLATES.find((t) => t.id === id)?.modules ?? []));
  }

  const chosen = mods.filter((m) => m.on && m.hours > 0);
  const r = Number(rate);
  const w = Number(weekly);
  const preview =
    chosen.length && r >= 0 && w > 0 && start
      ? buildQuote({ modules: chosen, rate: r, weeklyHours: w, start, breakdown })
      : null;
  const tpl = QUOTE_TEMPLATES.find((t) => t.id === template);

  return (
    <div className="quote-assistant" role="group" aria-label="Asistente de presupuesto">
      <div className="quote-assistant-head">
        <strong>
          <Wand2 size={15} aria-hidden /> Asistente de presupuesto
        </strong>
        <span className="muted small">
          Elige el tipo de proyecto y los módulos: el asistente arma los ítems (horas × tarifa), el cronograma y las
          condiciones. Después puedes ajustar todo.
        </span>
      </div>

      <div className="quote-assistant-grid">
        <label className="field span-2">
          <span>Tipo de proyecto</span>
          <select value={template} onChange={(e) => void pick(e.target.value)}>
            {QUOTE_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
            <option value="proyecto">Usar los módulos del cronograma de este proyecto</option>
          </select>
        </label>
        <label className="field">
          <span>Moneda</span>
          <select value={currency} onChange={(e) => changeCurrency(e.target.value)}>
            {[...new Set([currency, ...CURRENCIES])].map((c) => (
              <option key={c} value={c}>
                {CURRENCY_LABEL[c] ?? c}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Tarifa por hora ({currency})</span>
          <input
            type="number"
            min="0"
            step={currencyDecimals(currency) === 0 ? '1000' : '0.5'}
            inputMode="decimal"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Horas por semana del equipo</span>
          <input
            type="number"
            min="1"
            max="200"
            step="1"
            inputMode="numeric"
            value={weekly}
            onChange={(e) => setWeekly(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Inicio estimado</span>
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
      </div>

      {note && <p className="muted small">{note}</p>}
      <ul className="assistant-modules">
        {mods.map((m) => (
          <li key={m.key} className={m.on ? 'is-on' : ''}>
            <label className="check">
              <input
                type="checkbox"
                checked={m.on}
                onChange={(e) => setMods((ms) => ms.map((x) => (x.key === m.key ? { ...x, on: e.target.checked } : x)))}
              />
              <span>
                {m.title}
                {m.detail && <small className="muted"> · {m.detail}</small>}
              </span>
            </label>
            <label className="assistant-hours">
              <input
                aria-label={`Horas de ${m.title}`}
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                value={m.hours}
                onChange={(e) =>
                  setMods((ms) => ms.map((x) => (x.key === m.key ? { ...x, hours: Number(e.target.value) } : x)))
                }
              />
              <span>h</span>
            </label>
          </li>
        ))}
      </ul>
      <form
        className="assistant-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (custom.trim().length < 2) return;
          setMods((ms) => [...ms, { key: `c${Date.now()}`, title: custom.trim(), hours: 20, on: true }]);
          setCustom('');
        }}
      >
        <input
          aria-label="Nuevo módulo"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          placeholder="Agregar otro módulo…"
          maxLength={120}
        />
        <button type="submit" className="btn btn-ghost btn-xs">
          <Plus size={14} /> Agregar
        </button>
      </form>

      <div className="assistant-options">
        <label className="check">
          <input type="checkbox" checked={breakdown} onChange={(e) => setBreakdown(e.target.checked)} /> Desglosar cada
          módulo en análisis, desarrollo y pruebas
        </label>
        {hasContent && (
          <label className="check">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Reemplazar los
            ítems y el cronograma actuales
          </label>
        )}
      </div>

      <div className="assistant-foot">
        <span className="assistant-summary" role="status">
          {preview
            ? `${chosen.length} módulo${chosen.length === 1 ? '' : 's'} · ${preview.hours} h · ${formatMoney(preview.hours * r, currency)} + impuestos · fin estimado ${preview.end ? formatDay(preview.end) : '—'}`
            : 'Marca al menos un módulo e indica la tarifa y las horas por semana.'}
        </span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!preview}
          onClick={() => preview && onApply(preview, tpl?.intro ?? '', replace || !hasContent)}
        >
          <Wand2 size={15} /> Completar presupuesto
        </button>
      </div>
    </div>
  );
}

// ---------- Equipo: todos los presupuestos (pestaña Presupuestos) ----------
const FILTERS: { id: 'todos' | QuoteStatus; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'borrador', label: 'Borradores' },
  { id: 'enviado', label: 'Pendientes de firma' },
  { id: 'aprobado', label: 'Aprobados' },
  { id: 'rechazado', label: 'Rechazados' },
];

export function AdminQuotes({ projects, me }: { projects: Project[]; me: Profile }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [projectId, setProjectId] = useState('');
  const [filter, setFilter] = useState<'todos' | QuoteStatus>('todos');
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  // Estable: ProjectQuotes lo usa en sus dependencias y avisa después de cada cambio.
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const ids = projects.map((p) => p.id).join(',');

  useEffect(() => {
    let alive = true;
    listQuotes(ids ? ids.split(',') : [])
      .then((q) => alive && setQuotes(q))
      .catch((e) => alive && setError(e instanceof Error ? e.message : 'No pudimos cargar los presupuestos.'));
    return () => {
      alive = false;
    };
  }, [ids, version]);

  const project = projects.find((p) => p.id === projectId) ?? null;
  const title = (id: string) => projects.find((p) => p.id === id)?.title ?? '';
  const shown = (quotes ?? []).filter((q) => filter === 'todos' || q.status === filter);
  const pending = (quotes ?? []).filter((q) => q.status === 'enviado').length;
  const active = projects.filter((p) => p.status !== 'cancelado');

  return (
    <section className="admin-quotes">
      <div className="card admin-quotes-pick">
        <label className="field">
          <span>Proyecto</span>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Elige un proyecto para crear o editar sus presupuestos…</option>
            {active.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
                {p.client ? ` · ${p.client.company || p.client.full_name || p.client.email}` : ''}
              </option>
            ))}
          </select>
        </label>
        {project ? (
          <ProjectQuotes key={project.id} project={project} me={me} onChanged={refresh} />
        ) : (
          <p className="muted small">
            Al elegir un proyecto puedes crear un presupuesto nuevo con el asistente. También están en el detalle de
            cada proyecto.
          </p>
        )}
      </div>

      <div className="admin-quotes-head">
        <h3 className="panel-h">Todos los presupuestos</h3>
        {pending > 0 && (
          <span className="muted small">
            {pending} pendiente{pending === 1 ? '' : 's'} de firma
          </span>
        )}
      </div>
      <div className="filter-chips" role="group" aria-label="Filtrar por estado">
        {FILTERS.map((f) => (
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
      {quotes === null ? (
        <p className="muted">Cargando…</p>
      ) : shown.length === 0 ? (
        <p className="empty">
          {quotes.length === 0
            ? 'Todavía no hay presupuestos. Elige un proyecto arriba y toca «Nuevo presupuesto».'
            : 'No hay presupuestos con este estado.'}
        </p>
      ) : (
        <ul className="quote-list">
          {shown.map((q) => (
            <li key={q.id}>
              <div className="quote-row">
                <div className="quote-main">
                  <strong>
                    {quoteNumber(q.number)} · {q.title}
                  </strong>
                  <span className="muted small">
                    {title(q.project_id)} · {formatMoney(quoteTotals(q).total, q.currency)}
                    {q.status === 'aprobado' && q.signer_name && ` · firmado por ${q.signer_name}`}
                  </span>
                </div>
                <QuoteStatusBadge status={q.status} expired={isExpired(q)} />
                <div className="quote-tools">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      setProjectId(q.project_id);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    <Pencil size={14} /> Gestionar
                  </button>
                  <a className="btn btn-ghost btn-xs" href={quoteUrl(q.id)} target="_blank" rel="noopener">
                    <ExternalLink size={14} /> Ver / PDF
                  </a>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------- Cliente: presupuestos recibidos ----------
export function ClientQuotes({ projects }: { projects: Project[] }) {
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [error, setError] = useState('');
  const ids = projects.map((p) => p.id).join(',');

  useEffect(() => {
    let alive = true;
    listQuotes(ids ? ids.split(',') : [])
      .then((q) => alive && setQuotes(q.filter((x) => x.status !== 'anulado')))
      .catch((e) => alive && setError(e instanceof Error ? e.message : 'No pudimos cargar los presupuestos.'));
    return () => {
      alive = false;
    };
  }, [ids]);

  if (error) return <p className="form-msg form-msg-error">{error}</p>;
  if (quotes === null) return <p className="muted">Cargando…</p>;
  if (quotes.length === 0) {
    return <p className="empty">Cuando el equipo te envíe un presupuesto, lo verás aquí para revisarlo y firmarlo.</p>;
  }
  const title = (id: string) => projects.find((p) => p.id === id)?.title ?? '';
  const pending = quotes.filter((q) => q.status === 'enviado' && !isExpired(q));

  return (
    <div className="client-quotes">
      {pending.length > 0 && (
        <p className="quote-pending-note" role="status">
          <FileSignature size={16} aria-hidden /> Tienes {pending.length} presupuesto{pending.length === 1 ? '' : 's'}{' '}
          pendiente{pending.length === 1 ? '' : 's'} de aprobación.
        </p>
      )}
      <ul className="quote-list">
        {quotes.map((q) => {
          const t = quoteTotals(q);
          const expired = isExpired(q);
          return (
            <li key={q.id}>
              <div className="quote-row">
                <div className="quote-main">
                  <strong>
                    {quoteNumber(q.number)} · {q.title}
                  </strong>
                  <span className="muted small">
                    {title(q.project_id)} · {formatMoney(t.total, q.currency)}
                    {q.valid_until && ` · válido hasta ${formatDay(q.valid_until)}`}
                  </span>
                </div>
                <QuoteStatusBadge status={q.status} expired={expired} />
                <a
                  className={`btn btn-xs ${q.status === 'enviado' && !expired ? 'btn-primary' : 'btn-ghost'}`}
                  href={quoteUrl(q.id)}
                >
                  {q.status === 'enviado' && !expired ? (
                    <>
                      <FileSignature size={14} /> Revisar y firmar
                    </>
                  ) : (
                    <>
                      <ExternalLink size={14} /> Ver / PDF
                    </>
                  )}
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------- Firma manuscrita ----------
/** Lienzo para firmar con el dedo, lápiz o mouse. Devuelve un PNG (data URL) o null si está vacío. */
export function SignaturePad({ onChange }: { onChange: (png: string | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const strokes = useRef(0);
  const last = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = Math.max(window.devicePixelRatio || 1, 2);
    let width = 0;
    const setup = () => {
      const rect = c.getBoundingClientRect();
      // En el celular, mostrar u ocultar la barra del navegador dispara "resize" sin cambiar el ancho:
      // en ese caso no se toca el lienzo, para no borrar la firma.
      if (Math.round(rect.width) === width) return;
      const previous = width && strokes.current > 0 ? c.toDataURL('image/png') : null;
      width = Math.round(rect.width);
      c.width = Math.round(rect.width * ratio);
      c.height = Math.round(rect.height * ratio);
      const ctx = c.getContext('2d')!;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#0b1a33';
      if (previous) {
        // Si cambia el ancho (giro de pantalla), se redibuja la firma escalada.
        const img = new Image();
        img.onload = () => {
          ctx.drawImage(img, 0, 0, rect.width, rect.height);
          onChange(c.toDataURL('image/png'));
        };
        img.src = previous;
      }
    };
    setup();
    window.addEventListener('resize', setup);
    return () => window.removeEventListener('resize', setup);
  }, [onChange]);

  const point = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function down(e: ReactPointerEvent<HTMLCanvasElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = point(e);
    const ctx = e.currentTarget.getContext('2d')!;
    ctx.beginPath();
    ctx.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = '#0b1a33';
    ctx.fill();
  }
  function moveTo(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawing.current || !last.current) return;
    const p = point(e);
    const ctx = e.currentTarget.getContext('2d')!;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    strokes.current += Math.hypot(p.x - last.current.x, p.y - last.current.y);
    last.current = p;
  }
  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    // Un toque suelto no cuenta como firma.
    if (strokes.current > 25 && canvas.current) onChange(canvas.current.toDataURL('image/png'));
  }
  function clear() {
    const c = canvas.current;
    if (!c) return;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    strokes.current = 0;
    onChange(null);
  }

  return (
    <div className="signature-pad">
      <canvas
        ref={canvas}
        aria-label="Espacio para firmar: dibuja tu firma con el dedo, lápiz o mouse"
        onPointerDown={down}
        onPointerMove={moveTo}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={up}
      />
      <span className="signature-line" aria-hidden>
        Firma
      </span>
      <button type="button" className="btn btn-ghost btn-xs signature-clear" onClick={clear}>
        <RotateCcw size={13} /> Borrar
      </button>
    </div>
  );
}
