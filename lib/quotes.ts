// Presupuestos: el admin los arma y envía; el cliente los aprueba con firma digital o los rechaza.
import { supabase } from './supabase';
import type { Profile, Project } from './db';

export type QuoteStatus = 'borrador' | 'enviado' | 'aprobado' | 'rechazado' | 'anulado';

export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  borrador: 'Borrador',
  enviado: 'Pendiente de firma',
  aprobado: 'Aprobado y firmado',
  rechazado: 'Rechazado',
  anulado: 'Anulado',
};

export interface QuoteItem {
  id: string;
  quote_id: string;
  position: number;
  description: string;
  detail: string;
  quantity: number;
  unit: string;
  unit_price: number;
}

/** Etapa del cronograma propuesto (se replica en el cronograma del proyecto al firmar). */
export interface QuoteStage {
  id: string;
  quote_id: string;
  position: number;
  phase_title: string;
  title: string;
  detail: string;
  start_date: string | null;
  end_date: string | null;
}

export interface Quote {
  id: string;
  project_id: string;
  number: number;
  title: string;
  intro: string;
  terms: string;
  currency: string;
  tax_rate: number;
  tax_label: string;
  discount: number;
  valid_until: string | null;
  status: QuoteStatus;
  sent_at: string | null;
  signer_name: string | null;
  signer_doc: string | null;
  signature: string | null;
  signed_at: string | null;
  signed_ip: string | null;
  signed_user_agent: string | null;
  content_hash: string | null;
  responded_at: string | null;
  reject_reason: string | null;
  created_at: string;
  updated_at: string;
  schedule_applied_at: string | null;
  items: QuoteItem[];
  stages: QuoteStage[];
  project?:
    | (Pick<Project, 'id' | 'title' | 'service' | 'client_id'> & {
        client: Pick<Profile, 'full_name' | 'email' | 'company' | 'whatsapp_phone' | 'notify_whatsapp'> | null;
      })
    | null;
}

export type QuoteFields = Pick<
  Quote,
  'title' | 'intro' | 'terms' | 'currency' | 'tax_rate' | 'tax_label' | 'discount' | 'valid_until'
>;
export type QuoteItemFields = Pick<QuoteItem, 'description' | 'detail' | 'quantity' | 'unit' | 'unit_price'>;
export type QuoteStageFields = Pick<QuoteStage, 'phase_title' | 'title' | 'detail' | 'start_date' | 'end_date'>;

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

const LIST_SELECT = '*, items:web_quote_items(*), stages:web_quote_stages(*)';
const FULL_SELECT =
  '*, items:web_quote_items(*), stages:web_quote_stages(*), project:web_projects(id,title,service,client_id,client:web_profiles!web_projects_client_id_fkey(full_name,email,company,whatsapp_phone,notify_whatsapp))';

function sortItems(q: Quote): Quote {
  return {
    ...q,
    items: [...(q.items ?? [])].sort((a, b) => a.position - b.position),
    stages: [...(q.stages ?? [])].sort((a, b) => a.position - b.position),
  };
}

/** Presupuestos de los proyectos indicados (el cliente solo recibe los no borradores, por RLS). */
export async function listQuotes(projectIds: string[]) {
  if (projectIds.length === 0) return [];
  const rows = check(
    await supabase()
      .from('web_quotes')
      .select(LIST_SELECT)
      .in('project_id', projectIds)
      .order('number', { ascending: false })
      .overrideTypes<Quote[], { merge: false }>(),
  );
  return rows.map(sortItems);
}

export async function getQuote(id: string) {
  const rows = check(
    await supabase()
      .from('web_quotes')
      .select(FULL_SELECT)
      .eq('id', id)
      .limit(1)
      .overrideTypes<Quote[], { merge: false }>(),
  );
  return rows[0] ? sortItems(rows[0]) : null;
}

export async function createQuote(
  projectId: string,
  createdBy: string,
  fields: Partial<QuoteFields> & { title: string },
) {
  const rows = check(
    await supabase()
      .from('web_quotes')
      .insert({ project_id: projectId, created_by: createdBy, ...fields })
      .select('id')
      .overrideTypes<{ id: string }[], { merge: false }>(),
  );
  return rows[0].id;
}

export async function updateQuote(id: string, fields: Partial<QuoteFields>) {
  check(await supabase().from('web_quotes').update(fields).eq('id', id));
}

export async function setQuoteStatus(id: string, status: 'borrador' | 'enviado' | 'anulado') {
  check(await supabase().from('web_quotes').update({ status }).eq('id', id));
}

export async function deleteQuote(id: string) {
  check(await supabase().from('web_quotes').delete().eq('id', id));
}

/** Reemplaza los ítems de un borrador por los indicados (en ese orden). */
export async function saveQuoteItems(quoteId: string, items: QuoteItemFields[]) {
  check(await supabase().from('web_quote_items').delete().eq('quote_id', quoteId));
  if (items.length === 0) return;
  check(
    await supabase()
      .from('web_quote_items')
      .insert(items.map((it, position) => ({ ...it, quote_id: quoteId, position }))),
  );
}

/** Reemplaza el cronograma propuesto de un borrador. */
export async function saveQuoteStages(quoteId: string, stages: QuoteStageFields[]) {
  check(await supabase().from('web_quote_stages').delete().eq('quote_id', quoteId));
  if (stages.length === 0) return;
  check(
    await supabase()
      .from('web_quote_stages')
      .insert(stages.map((st, position) => ({ ...st, quote_id: quoteId, position }))),
  );
}

/** Copia un presupuesto (con sus ítems) como borrador nuevo: para hacer otra versión. */
export async function duplicateQuote(q: Quote, createdBy: string) {
  const id = await createQuote(q.project_id, createdBy, {
    title: q.title,
    intro: q.intro,
    terms: q.terms,
    currency: q.currency,
    tax_rate: q.tax_rate,
    tax_label: q.tax_label,
    discount: q.discount,
    valid_until: null,
  });
  await saveQuoteItems(
    id,
    q.items.map(({ description, detail, quantity, unit, unit_price }) => ({
      description,
      detail,
      quantity,
      unit,
      unit_price,
    })),
  );
  await saveQuoteStages(
    id,
    q.stages.map(({ phase_title, title, detail, start_date, end_date }) => ({
      phase_title,
      title,
      detail,
      start_date,
      end_date,
    })),
  );
  return id;
}

export async function signQuote(id: string, name: string, doc: string, signature: string) {
  return check(
    await supabase().rpc('web_sign_quote', {
      p_id: id,
      p_name: name,
      p_doc: doc,
      p_signature: signature,
      p_user_agent: navigator.userAgent.slice(0, 400),
    }),
  ) as { content_hash: string; signed_at: string; stages: number };
}

export async function rejectQuote(id: string, reason: string) {
  check(await supabase().rpc('web_reject_quote', { p_id: id, p_reason: reason }));
}

/** true si el contenido actual coincide con el que se firmó. */
export async function verifyQuote(id: string) {
  return check(await supabase().rpc('web_verify_quote', { p_id: id })) as boolean | null;
}

// ---------- Cálculos (los mismos que web_quote_total) ----------
const round2 = (n: number) => Math.round(n * 100) / 100;

export function quoteTotals(
  q: Pick<Quote, 'discount' | 'tax_rate'> & { items: Pick<QuoteItem, 'quantity' | 'unit_price'>[] },
) {
  const subtotal = round2(q.items.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0));
  const discount = Math.min(Number(q.discount) || 0, subtotal);
  const base = round2(subtotal - discount);
  const tax = round2((base * (Number(q.tax_rate) || 0)) / 100);
  return { subtotal, discount, base, tax, total: round2(base + tax) };
}

export function isExpired(q: Pick<Quote, 'valid_until' | 'status'>) {
  if (!q.valid_until || q.status !== 'enviado') return false;
  return q.valid_until < new Date().toLocaleDateString('en-CA');
}

export function quoteNumber(n: number) {
  return `P-${String(n).padStart(4, '0')}`;
}
