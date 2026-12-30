'use client';
import { Fragment, useCallback, useEffect, useMemo, useState, type SyntheticEvent } from 'react';
import { MessageCircle, Pause, Play, Plus, Trash2, Wallet, X } from 'lucide-react';
import {
  CHARGE_STATUS_LABEL,
  CHARGE_TYPE_LABEL,
  CURRENCIES,
  CURRENCY_LABEL,
  addPayment,
  chargeState,
  createCharge,
  deleteCharge,
  deletePayment,
  formatDay,
  formatMoney,
  formatMonth,
  getPaymentInfo,
  listCharges,
  monthlyPeriods,
  reminderMessage,
  todayISO,
  updateCharge,
  type Charge,
  type ChargeState,
  type ChargeType,
} from '@/lib/billing';
import { formatDate, getDefaultCurrency, saveSetting, type Profile, type Project } from '@/lib/db';
import { text } from '@/lib/form';
import { whatsappUrl } from '@/lib/whatsapp';

type Filter = 'atencion' | 'todos' | 'mensual' | 'fijo';

function StatusBadge({ s }: { s: ChargeState }) {
  return (
    <span className={`charge-status charge-status-${s.status}`}>
      {CHARGE_STATUS_LABEL[s.status]}
      {s.status === 'vencido' && s.overdue.length > 1 ? ` · ${s.overdue.length} meses` : ''}
    </span>
  );
}

function dueText(s: ChargeState) {
  if (!s.nextDue) return '—';
  const d = s.daysToDue ?? 0;
  const rel = d < 0 ? `hace ${-d} d` : d === 0 ? 'hoy' : `en ${d} d`;
  return `${formatDay(s.nextDue)} (${rel})`;
}

/** Abre WhatsApp con el recordatorio ya escrito (o avisa que falta el número). */
function RemindButton({ c, s, info, onSent }: { c: Charge; s: ChargeState; info: string; onSent: () => void }) {
  const phone = c.project?.client?.whatsapp_phone ?? '';
  if (!phone) {
    return (
      <span className="muted small" title="Carga el WhatsApp del cliente en Usuarios">
        Sin WhatsApp
      </span>
    );
  }
  return (
    <a
      className="btn btn-wa btn-xs"
      href={whatsappUrl(phone, reminderMessage(c, s, info))}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onSent}
    >
      <MessageCircle size={14} /> Recordar
    </a>
  );
}

/** Suma por moneda, como texto (ej.: "150,00 US$ · 500,00 ARS"). */
function moneyByCurrency(m: Map<string, number>) {
  return m.size ? [...m].map(([cur, v]) => formatMoney(v, cur)).join(' · ') : '—';
}

/** Bloque de cobros para el Resumen del admin. */
export function BillingSummary({ onOpen }: { onOpen: () => void }) {
  const [charges, setCharges] = useState<Charge[] | null>(null);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const today = todayISO();

  const load = useCallback(async () => {
    try {
      const [c, i] = await Promise.all([listCharges(), getPaymentInfo()]);
      setCharges(c);
      setInfo(i);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar los cobros.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <p className="form-msg form-msg-error">{error}</p>;
  if (charges === null) return <p className="muted">Cargando cobros…</p>;

  const rows = charges.map((c) => ({ c, s: chargeState(c, today) }));
  const month = today.slice(0, 7);
  const collected = new Map<string, number>();
  const toCollect = new Map<string, number>();
  for (const { c, s } of rows) {
    for (const p of c.payments) {
      if (p.paid_at.startsWith(month)) collected.set(c.currency, (collected.get(c.currency) ?? 0) + p.amount);
    }
    if (!c.active) continue;
    const pending =
      c.type === 'fijo'
        ? s.nextDue?.startsWith(month) || s.status === 'vencido'
          ? s.balance
          : 0
        : monthlyPeriods(c, today).filter((p) => !p.paid && p.due.slice(0, 7) <= month).length * c.amount;
    if (pending) toCollect.set(c.currency, (toCollect.get(c.currency) ?? 0) + pending);
  }
  const attention = rows
    .filter(({ s }) => s.status === 'vencido' || s.status === 'por_vencer')
    .sort((a, b) => (a.s.nextDue ?? '').localeCompare(b.s.nextDue ?? ''));

  return (
    <section className="billing-overview">
      <div className="toolbar">
        <h3 className="panel-h">Cobros</h3>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onOpen}>
          Ver cobros
        </button>
      </div>
      <div className="stats">
        <button type="button" className="stat" onClick={onOpen}>
          <span>Vencidos</span>
          <strong className={attention.some(({ s }) => s.status === 'vencido') ? 'stat-alert' : ''}>
            {rows.filter(({ s }) => s.status === 'vencido').length}
          </strong>
        </button>
        <button type="button" className="stat" onClick={onOpen}>
          <span>Por vencer (7 días)</span>
          <strong>{rows.filter(({ s }) => s.status === 'por_vencer').length}</strong>
        </button>
        <button type="button" className="stat" onClick={onOpen}>
          <span>Por cobrar (incluye vencidos)</span>
          <strong className="stat-money">{moneyByCurrency(toCollect)}</strong>
        </button>
        <button type="button" className="stat" onClick={onOpen}>
          <span>Cobrado este mes</span>
          <strong className="stat-money">{moneyByCurrency(collected)}</strong>
        </button>
      </div>
      {charges.length === 0 ? (
        <p className="muted">
          Todavía no hay cobros.{' '}
          <button type="button" className="link-btn" onClick={onOpen}>
            Crear el primero
          </button>
        </p>
      ) : attention.length === 0 ? (
        <p className="muted">No hay cobros vencidos ni por vencer.</p>
      ) : (
        <ul className="attention-list" aria-label="Cobros que requieren atención">
          {attention.slice(0, 6).map(({ c, s }) => (
            <li key={c.id}>
              <div>
                <strong>{c.project?.client?.full_name || c.project?.client?.email}</strong>
                <span className="muted small">
                  {c.concept} · {formatMoney(c.type === 'fijo' ? s.balance : c.amount, c.currency)}
                  {c.type === 'mensual' ? ' / mes' : ''}
                </span>
              </div>
              <div className="attention-due">
                <StatusBadge s={s} />
                <small className="muted">{dueText(s)}</small>
              </div>
              <RemindButton
                c={c}
                s={s}
                info={info}
                onSent={() => void updateCharge(c.id, { last_reminded_at: new Date().toISOString() }).then(load)}
              />
            </li>
          ))}
          {attention.length > 6 && (
            <li className="attention-more">
              <button type="button" className="link-btn" onClick={onOpen}>
                Ver los {attention.length} cobros que requieren atención
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

/** Cobros (solo admin): alta, estado, pagos y recordatorios por WhatsApp. */
export function AdminBilling({ projects, me }: { projects: Project[]; me: Profile }) {
  const [charges, setCharges] = useState<Charge[] | null>(null);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState<Filter>('todos');
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState<ChargeType>('mensual');
  const [paying, setPaying] = useState<string | null>(null);
  const [editInfo, setEditInfo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [currency, setCurrency] = useState('USD');
  useEffect(() => {
    void getDefaultCurrency().then(setCurrency);
  }, []);
  const today = todayISO();

  const load = useCallback(async () => {
    try {
      const [c, i] = await Promise.all([listCharges(), getPaymentInfo()]);
      setCharges(c);
      setInfo(i);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar los cobros.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => (charges ?? []).map((c) => ({ c, s: chargeState(c, today) })), [charges, today]);
  const visible = rows.filter(({ c, s }) =>
    filter === 'atencion'
      ? s.status === 'vencido' || s.status === 'por_vencer'
      : filter === 'todos'
        ? true
        : c.type === filter,
  );
  const month = today.slice(0, 7);
  const collected = new Map<string, number>();
  for (const { c } of rows) {
    for (const p of c.payments) {
      if (p.paid_at.startsWith(month)) collected.set(c.currency, (collected.get(c.currency) ?? 0) + p.amount);
    }
  }
  const count = (st: string) => rows.filter(({ s }) => s.status === st).length;

  async function create(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const amount = Number(text(f, 'amount').replace(',', '.'));
    setError('');
    setNotice('');
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Indica un monto mayor a 0.');
      return;
    }
    setBusy(true);
    try {
      await createCharge({
        project_id: text(f, 'project_id'),
        concept: text(f, 'concept'),
        amount,
        currency: text(f, 'currency'),
        type,
        due_date: type === 'fijo' ? text(f, 'due_date') : null,
        billing_day: type === 'mensual' ? Number(text(f, 'billing_day')) : null,
        start_date: type === 'mensual' ? text(f, 'start_date') || today : today,
        end_date: type === 'mensual' ? text(f, 'end_date') || null : null,
        notes: text(f, 'notes'),
        created_by: me.id,
      });
      setAdding(false);
      await load();
      setNotice('Cobro creado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos crear el cobro.');
    } finally {
      setBusy(false);
    }
  }

  async function pay(c: Charge, e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const amount = Number(text(f, 'amount').replace(',', '.'));
    setError('');
    setNotice('');
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Indica un monto mayor a 0.');
      return;
    }
    setBusy(true);
    try {
      await addPayment({
        charge_id: c.id,
        period: c.type === 'mensual' ? text(f, 'period') : null,
        amount,
        paid_at: text(f, 'paid_at') || today,
        method: text(f, 'method'),
        note: '',
        recorded_by: me.id,
      });
      setPaying(null);
      await load();
      setNotice('Pago registrado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos registrar el pago.');
    } finally {
      setBusy(false);
    }
  }

  async function act(fn: () => Promise<void>, ok: string) {
    setError('');
    setNotice('');
    try {
      await fn();
      await load();
      setNotice(ok);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos completar la acción.');
    }
  }

  async function saveInfo(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = text(new FormData(e.currentTarget), 'payment_info');
    await act(async () => {
      await saveSetting('payment_info', value);
      setEditInfo(false);
    }, 'Datos de pago guardados.');
  }

  const billable = projects.filter((p) => p.status !== 'cancelado');

  return (
    <section>
      <div className="toolbar">
        <h3 className="panel-h">Cobros</h3>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setAdding((v) => !v)}>
          <Plus size={16} /> Nuevo cobro
        </button>
      </div>

      <div className="stats billing-summary">
        <button type="button" className="stat" onClick={() => setFilter('atencion')}>
          <span>Vencidos</span>
          <strong className={count('vencido') ? 'stat-alert' : ''}>{count('vencido')}</strong>
        </button>
        <button type="button" className="stat" onClick={() => setFilter('atencion')}>
          <span>Por vencer (7 días)</span>
          <strong>{count('por_vencer')}</strong>
        </button>
        <button type="button" className="stat" onClick={() => setFilter('mensual')}>
          <span>Mensuales activos</span>
          <strong>{rows.filter(({ c }) => c.type === 'mensual' && c.active).length}</strong>
        </button>
        <div className="stat">
          <span>Cobrado este mes</span>
          <strong className="stat-money">{moneyByCurrency(collected)}</strong>
        </div>
      </div>

      <div className="card payment-info">
        <div className="links-head">
          <h4 className="detail-h">
            <Wallet size={15} /> Datos de pago
          </h4>
          {!editInfo && (
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => setEditInfo(true)}>
              {info ? 'Editar' : 'Agregar'}
            </button>
          )}
        </div>
        {editInfo ? (
          <form className="payment-info-form" onSubmit={(e) => void saveInfo(e)}>
            <label className="field">
              <span>Se incluyen en los recordatorios y el cliente los ve en su portal</span>
              <textarea
                name="payment_info"
                rows={4}
                maxLength={1000}
                defaultValue={info}
                placeholder={'Ej.: Transferencia bancaria\nBanco: …\nCuenta / alias: …\nTitular: …'}
              />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditInfo(false)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary btn-sm">
                Guardar
              </button>
            </div>
          </form>
        ) : info ? (
          <p className="payment-info-text">{info}</p>
        ) : (
          <p className="muted small">
            Agrega cómo te pagan (banco, alias, link de pago) para incluirlo en los recordatorios.
          </p>
        )}
      </div>

      {adding && (
        <form className="card form-grid charge-form" onSubmit={(e) => void create(e)}>
          <h4 className="detail-h span-2">Nuevo cobro</h4>
          <label className="field span-2">
            <span>Proyecto · cliente</span>
            <select name="project_id" required defaultValue="">
              <option value="" disabled>
                Elige un proyecto
              </option>
              {billable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} · {p.client?.full_name || p.client?.email}
                </option>
              ))}
            </select>
          </label>
          <label className="field span-2">
            <span>Concepto</span>
            <input name="concept" required minLength={2} maxLength={160} placeholder="Ej.: Mantenimiento y hosting" />
          </label>
          <fieldset className="docs-kind span-2">
            <legend className="sr-only">Tipo de cobro</legend>
            <label className="check">
              <input type="radio" name="type" checked={type === 'mensual'} onChange={() => setType('mensual')} />{' '}
              Mensual
            </label>
            <label className="check">
              <input type="radio" name="type" checked={type === 'fijo'} onChange={() => setType('fijo')} /> Pago único
              (fijo)
            </label>
          </fieldset>
          <label className="field">
            <span>{type === 'mensual' ? 'Monto mensual' : 'Monto'}</span>
            <input name="amount" required inputMode="decimal" placeholder="0.00" />
          </label>
          <label className="field">
            <span>Moneda</span>
            <select name="currency" key={currency} defaultValue={currency}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {CURRENCY_LABEL[c] ?? c}
                </option>
              ))}
            </select>
          </label>
          {type === 'fijo' ? (
            <label className="field">
              <span>Vencimiento</span>
              <input name="due_date" type="date" required defaultValue={today} />
            </label>
          ) : (
            <>
              <label className="field">
                <span>Día de cobro (1 a 28)</span>
                <input name="billing_day" type="number" min={1} max={28} required defaultValue={10} />
              </label>
              <label className="field">
                <span>Desde</span>
                <input name="start_date" type="date" required defaultValue={today} />
              </label>
              <label className="field">
                <span>Hasta (opcional)</span>
                <input name="end_date" type="date" />
              </label>
            </>
          )}
          <label className="field span-2">
            <span>Notas internas (opcional)</span>
            <textarea name="notes" rows={2} maxLength={1000} />
          </label>
          <div className="form-actions span-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? 'Guardando…' : 'Crear cobro'}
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

      <div className="toolbar">
        <div className="filter-chips" role="group" aria-label="Filtrar cobros">
          {(
            [
              ['todos', 'Todos'],
              ['atencion', 'Vencidos y por vencer'],
              ['mensual', 'Mensuales'],
              ['fijo', 'Pagos únicos'],
            ] as [Filter, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`chip${filter === id ? ' is-active' : ''}`}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {charges === null ? (
        !error && <p className="muted">Cargando…</p>
      ) : visible.length === 0 ? (
        <p className="empty">{charges.length ? 'No hay cobros en este filtro.' : 'Todavía no hay cobros.'}</p>
      ) : (
        <div className="table-wrap">
          <table className="table charges-table">
            <thead>
              <tr>
                <th>Cliente · proyecto</th>
                <th>Concepto</th>
                <th>Monto</th>
                <th>Próximo vencimiento</th>
                <th>Estado</th>
                <th>
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ c, s }) => {
                const unpaid = monthlyPeriods(c, today).filter((p) => !p.paid);
                return (
                  <Fragment key={c.id}>
                    <tr className={c.active ? '' : 'is-off'}>
                      <td>
                        <strong>{c.project?.client?.full_name || c.project?.client?.email || '—'}</strong>
                        <span className="muted">{c.project?.title}</span>
                      </td>
                      <td>
                        {c.concept}
                        <br />
                        <small className="muted">
                          {CHARGE_TYPE_LABEL[c.type]}
                          {c.type === 'mensual' ? ` · día ${c.billing_day}` : ''}
                        </small>
                      </td>
                      <td>
                        {formatMoney(c.amount, c.currency)}
                        {c.type === 'fijo' && s.balance > 0 && s.balance < c.amount && (
                          <>
                            <br />
                            <small className="muted">Saldo {formatMoney(s.balance, c.currency)}</small>
                          </>
                        )}
                      </td>
                      <td>
                        {dueText(s)}
                        {s.nextPeriod && (
                          <>
                            <br />
                            <small className="muted">Cuota de {formatMonth(s.nextPeriod)}</small>
                          </>
                        )}
                      </td>
                      <td>
                        <StatusBadge s={s} />
                        {c.last_reminded_at && (
                          <small className="muted charge-reminded">Recordado el {formatDate(c.last_reminded_at)}</small>
                        )}
                      </td>
                      <td>
                        <div className="charge-actions">
                          {s.nextDue && (
                            <RemindButton
                              c={c}
                              s={s}
                              info={info}
                              onSent={() =>
                                void act(
                                  () => updateCharge(c.id, { last_reminded_at: new Date().toISOString() }),
                                  'Recordatorio abierto en WhatsApp.',
                                )
                              }
                            />
                          )}
                          {s.nextDue && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs"
                              aria-expanded={paying === c.id}
                              onClick={() => setPaying(paying === c.id ? null : c.id)}
                            >
                              Registrar pago
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={c.active ? `Pausar ${c.concept}` : `Reactivar ${c.concept}`}
                            title={c.active ? 'Pausar' : 'Reactivar'}
                            onClick={() =>
                              void act(
                                () => updateCharge(c.id, { active: !c.active }),
                                c.active ? 'Cobro pausado.' : 'Cobro reactivado.',
                              )
                            }
                          >
                            {c.active ? <Pause size={14} /> : <Play size={14} />}
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Eliminar ${c.concept}`}
                            onClick={() => {
                              if (window.confirm(`¿Eliminar el cobro "${c.concept}" y sus pagos registrados?`)) {
                                void act(() => deleteCharge(c.id), 'Cobro eliminado.');
                              }
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {paying === c.id && (
                      <tr className="edit-row">
                        <td colSpan={6} aria-label={`Registrar pago de ${c.concept}`}>
                          <form className="pay-form" onSubmit={(e) => void pay(c, e)}>
                            {c.type === 'mensual' && (
                              <label className="field">
                                <span>Mes</span>
                                <select name="period" defaultValue={s.nextPeriod ?? undefined} required>
                                  {unpaid.map((p) => (
                                    <option key={p.period} value={p.period}>
                                      {formatMonth(p.period)}
                                      {p.due < today ? ' (vencido)' : ''}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                            <label className="field">
                              <span>Monto ({c.currency})</span>
                              <input
                                name="amount"
                                required
                                inputMode="decimal"
                                defaultValue={c.type === 'fijo' ? s.balance : c.amount}
                              />
                            </label>
                            <label className="field">
                              <span>Fecha de pago</span>
                              <input name="paid_at" type="date" defaultValue={today} required />
                            </label>
                            <label className="field">
                              <span>Medio (opcional)</span>
                              <input name="method" maxLength={60} placeholder="Transferencia, efectivo…" />
                            </label>
                            <div className="form-actions">
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPaying(null)}>
                                Cancelar
                              </button>
                              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                                Guardar pago
                              </button>
                            </div>
                          </form>
                          {c.payments.length > 0 && (
                            <ul className="pay-history">
                              {[...c.payments]
                                .sort((a, b) => b.paid_at.localeCompare(a.paid_at))
                                .map((p) => (
                                  <li key={p.id}>
                                    {formatDay(p.paid_at)} · {formatMoney(p.amount, c.currency)}
                                    {p.period ? ` · ${formatMonth(p.period)}` : ''}
                                    {p.method ? ` · ${p.method}` : ''}
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      aria-label="Eliminar pago"
                                      onClick={() => {
                                        if (window.confirm('¿Eliminar este pago registrado?')) {
                                          void act(() => deletePayment(p.id), 'Pago eliminado.');
                                        }
                                      }}
                                    >
                                      <X size={13} />
                                    </button>
                                  </li>
                                ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Pagos del cliente (solo lectura). */
export function ClientBilling() {
  const [charges, setCharges] = useState<Charge[] | null>(null);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const today = todayISO();

  useEffect(() => {
    Promise.all([listCharges(), getPaymentInfo()])
      .then(([c, i]) => {
        setCharges(c);
        setInfo(i);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'No pudimos cargar tus pagos.'));
  }, []);

  if (error) return <p className="form-msg form-msg-error">{error}</p>;
  if (charges === null) return <p className="muted">Cargando…</p>;

  const rows = charges.map((c) => ({ c, s: chargeState(c, today) }));
  const pending = rows.filter(({ s }) => s.status === 'vencido' || s.status === 'por_vencer');

  return (
    <section>
      <h3 className="panel-h">Pagos</h3>
      {charges.length === 0 ? (
        <p className="empty">No tienes cobros registrados.</p>
      ) : (
        <>
          {pending.length > 0 && (
            <p className="form-msg form-msg-error">
              Tienes{' '}
              {pending.length === 1 ? 'un pago vencido o por vencer' : `${pending.length} pagos vencidos o por vencer`}.
              Revisa los datos para el pago más abajo.
            </p>
          )}
          <ul className="client-charges">
            {rows.map(({ c, s }) => (
              <li key={c.id} className="card">
                <div>
                  <strong>{c.concept}</strong>
                  <span className="muted small">
                    {c.project?.title} · {CHARGE_TYPE_LABEL[c.type]}
                  </span>
                </div>
                <div className="client-charge-amount">
                  {formatMoney(c.type === 'fijo' && s.balance ? s.balance : c.amount, c.currency)}
                  {c.type === 'mensual' && <small className="muted"> / mes</small>}
                </div>
                <div>
                  <StatusBadge s={s} />
                  {s.nextDue && <small className="muted"> Vence: {dueText(s)}</small>}
                </div>
              </li>
            ))}
          </ul>
          {info && (
            <div className="card payment-info">
              <h4 className="detail-h">
                <Wallet size={15} /> Datos para el pago
              </h4>
              <p className="payment-info-text">{info}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
