// Cobros: pagos únicos (fijo) o mensuales, pagos registrados y recordatorios por WhatsApp.
import { supabase } from './supabase';
import type { Profile, Project } from './db';

export type ChargeType = 'fijo' | 'mensual';
export type ChargeStatus = 'pagado' | 'al_dia' | 'pendiente' | 'por_vencer' | 'vencido' | 'pausado' | 'finalizado';

export interface ChargePayment {
  id: string;
  charge_id: string;
  period: string | null;
  amount: number;
  paid_at: string;
  method: string;
  note: string;
  created_at: string;
}

export interface Charge {
  id: string;
  project_id: string;
  concept: string;
  amount: number;
  currency: string;
  type: ChargeType;
  due_date: string | null;
  billing_day: number | null;
  start_date: string;
  end_date: string | null;
  active: boolean;
  notes: string;
  last_reminded_at: string | null;
  created_at: string;
  project:
    | (Pick<Project, 'id' | 'title' | 'client_id'> & {
        client: Pick<Profile, 'full_name' | 'email' | 'whatsapp_phone'> | null;
      })
    | null;
  payments: ChargePayment[];
}

export const CHARGE_TYPE_LABEL: Record<ChargeType, string> = { fijo: 'Pago único', mensual: 'Mensual' };
export const CHARGE_STATUS_LABEL: Record<ChargeStatus, string> = {
  pagado: 'Pagado',
  al_dia: 'Al día',
  pendiente: 'Pendiente',
  por_vencer: 'Por vencer',
  vencido: 'Vencido',
  pausado: 'Pausado',
  finalizado: 'Finalizado',
};
export const CURRENCIES = ['USD', 'PYG', 'ARS', 'UYU', 'BRL', 'CLP', 'MXN', 'PEN', 'COP', 'BOB', 'EUR'];

/** Nombre para los selectores de moneda. */
export const CURRENCY_LABEL: Record<string, string> = {
  USD: 'USD · Dólares',
  PYG: 'PYG · Guaraníes',
  ARS: 'ARS · Pesos argentinos',
  UYU: 'UYU · Pesos uruguayos',
  BRL: 'BRL · Reales',
  CLP: 'CLP · Pesos chilenos',
  MXN: 'MXN · Pesos mexicanos',
  PEN: 'PEN · Soles',
  COP: 'COP · Pesos colombianos',
  BOB: 'BOB · Bolivianos',
  EUR: 'EUR · Euros',
};

/** Monedas que se usan sin decimales (los guaraníes, por ejemplo). */
export function currencyDecimals(currency: string) {
  try {
    return new Intl.NumberFormat('es', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}
const SOON_DAYS = 7;

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

// ---------- Datos ----------
export async function listCharges() {
  const rows = check(
    await supabase()
      .from('web_charges')
      .select(
        '*, project:web_projects(id,title,client_id, client:web_profiles!web_projects_client_id_fkey(full_name,email,whatsapp_phone)), payments:web_charge_payments(*)',
      )
      .order('created_at', { ascending: false })
      .overrideTypes<Charge[], { merge: false }>(),
  );
  return rows.map((c) => ({
    ...c,
    amount: Number(c.amount),
    payments: (c.payments ?? []).map((p) => ({ ...p, amount: Number(p.amount) })),
  }));
}

export type NewCharge = Pick<
  Charge,
  | 'project_id'
  | 'concept'
  | 'amount'
  | 'currency'
  | 'type'
  | 'due_date'
  | 'billing_day'
  | 'start_date'
  | 'end_date'
  | 'notes'
> & { created_by: string };

export async function createCharge(c: NewCharge) {
  check(await supabase().from('web_charges').insert(c));
}

export async function updateCharge(id: string, fields: Partial<Pick<Charge, 'active' | 'last_reminded_at'>>) {
  check(await supabase().from('web_charges').update(fields).eq('id', id));
}

export async function deleteCharge(id: string) {
  check(await supabase().from('web_charges').delete().eq('id', id));
}

export async function addPayment(
  p: Pick<ChargePayment, 'charge_id' | 'period' | 'amount' | 'paid_at' | 'method' | 'note'> & { recorded_by: string },
) {
  const res = await supabase().from('web_charge_payments').insert(p);
  if (res.error?.code === '23505') throw new Error('Ese mes ya tiene un pago registrado.');
  check(res);
}

export async function deletePayment(id: string) {
  check(await supabase().from('web_charge_payments').delete().eq('id', id));
}

export async function getPaymentInfo() {
  return (check(await supabase().rpc('web_payment_info')) as string | null) ?? '';
}

// ---------- Fechas ----------
const pad = (n: number) => String(n).padStart(2, '0');
export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const parts = (iso: string) => iso.split('-').map(Number) as [number, number, number];
function daysBetween(a: string, b: string) {
  const [ya, ma, da] = parts(a);
  const [yb, mb, db] = parts(b);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000);
}
export function formatDay(iso: string) {
  const [y, m, d] = parts(iso);
  return new Date(y, m - 1, d).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' });
}
export function formatMonth(period: string) {
  const [y, m] = parts(period);
  return new Date(y, m - 1, 1).toLocaleDateString('es', { month: 'long', year: 'numeric' });
}
export function formatMoney(amount: number, currency: string) {
  try {
    // Guaraníes como se escriben en Paraguay: "Gs. 1.250.000", sin decimales.
    if (currency === 'PYG') return new Intl.NumberFormat('es-PY', { style: 'currency', currency }).format(amount);
    return new Intl.NumberFormat('es', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

// ---------- Estado de un cobro ----------
export interface Period {
  period: string; // AAAA-MM-01
  due: string;
  paid: boolean;
}

export interface ChargeState {
  status: ChargeStatus;
  /** Próximo vencimiento a cobrar (el más antiguo impago, o el siguiente). */
  nextDue: string | null;
  /** Mes a cobrar en mensuales. */
  nextPeriod: string | null;
  overdue: Period[];
  /** Saldo pendiente en pagos únicos; monto mensual en mensuales. */
  balance: number;
  daysToDue: number | null;
}

export function monthlyPeriods(c: Charge, today = todayISO()): Period[] {
  if (c.type !== 'mensual' || !c.billing_day) return [];
  const [sy, sm, sd] = parts(c.start_date);
  let y = sy;
  let m = sm;
  if (sd > c.billing_day) {
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  const [ty, tm] = parts(today);
  // Hasta el mes siguiente al actual (para mostrar el próximo vencimiento), o hasta la fecha de fin.
  let limY = tm === 12 ? ty + 1 : ty;
  let limM = tm === 12 ? 1 : tm + 1;
  if (c.end_date) {
    const [ey, em] = parts(c.end_date);
    if (ey * 12 + em < limY * 12 + limM) {
      limY = ey;
      limM = em;
    }
  }
  const paid = new Set(c.payments.map((p) => p.period));
  const out: Period[] = [];
  while (y * 12 + m <= limY * 12 + limM && out.length < 240) {
    const period = ymd(y, m, 1);
    out.push({ period, due: ymd(y, m, c.billing_day), paid: paid.has(period) });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export function chargeState(c: Charge, today = todayISO()): ChargeState {
  if (c.type === 'fijo') {
    const paid = c.payments.reduce((s, p) => s + p.amount, 0);
    const balance = Math.max(0, Math.round((c.amount - paid) * 100) / 100);
    const due = c.due_date ?? today;
    const days = daysBetween(today, due);
    const status: ChargeStatus =
      balance === 0
        ? 'pagado'
        : !c.active
          ? 'pausado'
          : days < 0
            ? 'vencido'
            : days <= SOON_DAYS
              ? 'por_vencer'
              : 'pendiente';
    return {
      status,
      nextDue: balance === 0 ? null : due,
      nextPeriod: null,
      overdue: [],
      balance,
      daysToDue: balance ? days : null,
    };
  }
  const periods = monthlyPeriods(c, today);
  const overdue = periods.filter((p) => !p.paid && p.due < today);
  const next = overdue[0] ?? periods.find((p) => !p.paid && p.due >= today) ?? null;
  const days = next ? daysBetween(today, next.due) : null;
  const ended = !next && !!c.end_date && c.end_date < today;
  const status: ChargeStatus = !c.active
    ? 'pausado'
    : overdue.length
      ? 'vencido'
      : ended
        ? 'finalizado'
        : days !== null && days <= SOON_DAYS
          ? 'por_vencer'
          : 'al_dia';
  return {
    status,
    nextDue: next?.due ?? null,
    nextPeriod: next?.period ?? null,
    overdue,
    balance: c.amount,
    daysToDue: days,
  };
}

/** Mensaje de recordatorio para WhatsApp. */
export function reminderMessage(c: Charge, s: ChargeState, paymentInfo: string) {
  const first = (c.project?.client?.full_name || '').split(' ')[0];
  const project = c.project?.title ? ` (${c.project.title})` : '';
  let detail: string;
  if (c.type === 'mensual') {
    const months = s.overdue.length > 1 ? s.overdue.map((p) => formatMonth(p.period)).join(', ') : '';
    detail = months
      ? `las cuotas de ${months} de "${c.concept}"${project}, por ${formatMoney(c.amount, c.currency)} cada una`
      : `la cuota${s.nextPeriod ? ` de ${formatMonth(s.nextPeriod)}` : ''} de "${c.concept}"${project}, por ${formatMoney(c.amount, c.currency)}`;
  } else {
    detail = `"${c.concept}"${project}, por ${formatMoney(s.balance, c.currency)}`;
  }
  const when = s.nextDue
    ? s.status === 'vencido'
      ? s.overdue.length > 1
        ? `, vencidas desde el ${formatDay(s.nextDue)}`
        : `, que venció el ${formatDay(s.nextDue)}`
      : `, con vencimiento el ${formatDay(s.nextDue)}`
    : '';
  return (
    `Hola${first ? ` ${first}` : ''}, te escribimos de ALMN Projects. Te recordamos el pago de ${detail}${when}.` +
    (paymentInfo ? `\n\nDatos para el pago:\n${paymentInfo}` : '') +
    `\n\nSi ya lo realizaste, por favor envíanos el comprobante. ¡Gracias!`
  );
}
