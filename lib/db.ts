// Consultas del portal. Todas pasan por RLS: cada rol solo obtiene lo que la base le permite.
import { supabase } from './supabase';

export type Role = 'admin' | 'funcionario' | 'cliente';
export type ProjectStatus = 'solicitado' | 'en_analisis' | 'en_desarrollo' | 'en_revision' | 'entregado' | 'cancelado';
export type LeadStatus = 'nuevo' | 'contactado' | 'convertido' | 'descartado';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  company: string;
  phone: string;
  role: Role;
  active: boolean;
  notify_email: boolean;
  notify_whatsapp: boolean;
  whatsapp_phone: string;
  whatsapp_opt_in_at: string | null;
  created_at: string;
}

export interface Project {
  id: string;
  client_id: string;
  assigned_to: string | null;
  title: string;
  description: string;
  service: string;
  status: ProjectStatus;
  progress: number;
  schedule_shared: boolean;
  created_at: string;
  updated_at: string;
  client?: Pick<Profile, 'full_name' | 'email' | 'company' | 'whatsapp_phone' | 'notify_whatsapp'> | null;
  assignee?: Pick<Profile, 'full_name' | 'email'> | null;
}

export interface ProjectUpdate {
  id: string;
  project_id: string;
  author_id: string;
  body: string;
  internal: boolean;
  created_at: string;
  author?: Pick<Profile, 'full_name' | 'email' | 'role'> | null;
}

export interface Lead {
  id: string;
  name: string;
  company: string;
  email: string;
  message: string;
  whatsapp_phone: string;
  status: LeadStatus;
  handled_by: string | null;
  created_at: string;
}

export interface ProjectLink {
  id: string;
  project_id: string;
  added_by: string;
  title: string;
  url: string;
  created_at: string;
}

export type DocumentKind = 'html' | 'enlace';

export interface ProjectDocument {
  id: string;
  project_id: string;
  added_by: string | null;
  kind: DocumentKind;
  title: string;
  description: string;
  url: string | null;
  storage_path: string | null;
  size_bytes: number | null;
  shared: boolean;
  created_at: string;
}

export interface NotificationRow {
  id: string;
  event: string;
  status: 'pendiente' | 'enviando' | 'enviado' | 'error';
  attempts: number;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
  recipient?: Pick<Profile, 'full_name' | 'email'> | null;
}

export const EVENT_LABEL: Record<string, string> = {
  lead_nuevo: 'Solicitud nueva',
  cliente_nuevo: 'Cliente registrado',
  solicitud_proyecto: 'Proyecto solicitado',
  proyecto_creado: 'Proyecto creado',
  estado_proyecto: 'Cambio de estado',
  proyecto_asignado: 'Proyecto asignado',
  novedad: 'Novedad',
  comentario_cliente: 'Comentario de cliente',
  enlace_compartido: 'Enlace compartido',
  cronograma_compartido: 'Cronograma compartido',
  documento_compartido: 'Documento compartido',
  comentario_documento: 'Comentario del cliente en documento',
  consulta_documento: 'Consulta al cliente en documento',
  modulo_completado: 'Módulo completado',
  presupuesto_enviado: 'Presupuesto enviado',
  presupuesto_firmado: 'Presupuesto firmado',
  presupuesto_rechazado: 'Presupuesto rechazado',
  pruebas_pendientes: 'Casos de prueba para el cliente',
  prueba_fallida: 'Caso de prueba con falla',
};

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrador',
  funcionario: 'Funcionario',
  cliente: 'Cliente',
};

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  solicitado: 'Solicitado',
  en_analisis: 'En análisis',
  en_desarrollo: 'En desarrollo',
  en_revision: 'En revisión',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
};

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  nuevo: 'Nuevo',
  contactado: 'Contactado',
  convertido: 'Convertido',
  descartado: 'Descartado',
};

const PROJECT_SELECT =
  '*, client:web_profiles!web_projects_client_id_fkey(full_name,email,company,whatsapp_phone,notify_whatsapp), assignee:web_profiles!web_projects_assigned_to_fkey(full_name,email)';

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

// ---------- Perfil ----------
export async function getMyProfile(userId: string) {
  return check(await supabase().from('web_profiles').select('*').eq('id', userId).maybeSingle<Profile>());
}

export type MyProfileFields = Pick<
  Profile,
  'full_name' | 'company' | 'phone' | 'notify_email' | 'notify_whatsapp' | 'whatsapp_phone' | 'whatsapp_opt_in_at'
>;

export async function updateMyProfile(userId: string, fields: Partial<MyProfileFields>) {
  check(await supabase().from('web_profiles').update(fields).eq('id', userId));
}

// ---------- Usuarios (staff lee, admin edita) ----------
export async function listProfiles(role?: Role) {
  let q = supabase().from('web_profiles').select('*').order('created_at', { ascending: false });
  if (role) q = q.eq('role', role);
  return check(await q.overrideTypes<Profile[], { merge: false }>());
}

/** Datos de contacto de cualquier usuario (RLS: solo admin). El email se cambia con changeEmail. */
export async function updateProfileData(
  id: string,
  fields: Pick<Profile, 'full_name' | 'company' | 'phone' | 'whatsapp_phone'>,
) {
  check(await supabase().from('web_profiles').update(fields).eq('id', id));
}

export async function setProfileAccess(id: string, fields: Partial<Pick<Profile, 'role' | 'active'>>) {
  check(await supabase().from('web_profiles').update(fields).eq('id', id));
}

// ---------- Proyectos ----------
/** Un proyecto (RLS: el equipo ve todos; el cliente, solo los suyos). */
export async function getProject(id: string) {
  return (
    check(
      await supabase()
        .from('web_projects')
        .select(PROJECT_SELECT)
        .eq('id', id)
        .limit(1)
        .overrideTypes<Project[], { merge: false }>(),
    )[0] ?? null
  );
}

export async function listProjects(filter: { status?: ProjectStatus; clientId?: string } = {}) {
  let q = supabase().from('web_projects').select(PROJECT_SELECT).order('updated_at', { ascending: false });
  if (filter.status) q = q.eq('status', filter.status);
  if (filter.clientId) q = q.eq('client_id', filter.clientId);
  return check(await q.overrideTypes<Project[], { merge: false }>());
}

export async function createProject(p: Pick<Project, 'client_id' | 'title' | 'description' | 'service'>) {
  check(await supabase().from('web_projects').insert(p));
}

export async function updateProject(
  id: string,
  fields: Partial<Pick<Project, 'status' | 'assigned_to' | 'progress' | 'schedule_shared'>>,
) {
  check(await supabase().from('web_projects').update(fields).eq('id', id));
}

export async function listProjectUpdates(projectId: string) {
  return check(
    await supabase()
      .from('web_project_updates')
      .select('*, author:web_profiles(full_name,email,role)')
      .eq('project_id', projectId)
      .order('created_at', { ascending: true })
      .overrideTypes<ProjectUpdate[], { merge: false }>(),
  );
}

export async function addProjectUpdate(u: Pick<ProjectUpdate, 'project_id' | 'author_id' | 'body' | 'internal'>) {
  check(await supabase().from('web_project_updates').insert(u));
}

// ---------- Cronograma ----------
export type StageStatus = 'pendiente' | 'en_curso' | 'completada';

export interface ScheduleItem {
  id: string;
  project_id: string;
  title: string;
  description: string;
  start_date: string | null; // YYYY-MM-DD; sin fecha = solo en el listado, no en el Gantt
  end_date: string | null;
  status: StageStatus;
  position: number;
  phase_id: string | null;
  /** Etapa principal, si esta es una sub-etapa (un nivel). */
  parent_id: string | null;
}

export const STAGE_STATUS_LABEL: Record<StageStatus, string> = {
  pendiente: 'Pendiente',
  en_curso: 'En curso',
  completada: 'Completada',
};

/** Etapas de uno o varios proyectos (RLS: el cliente solo ve cronogramas compartidos). */
export async function listSchedule(projectIds: string[]) {
  if (projectIds.length === 0) return [];
  return check(
    await supabase()
      .from('web_schedule_items')
      .select('id,project_id,title,description,start_date,end_date,status,position,phase_id,parent_id')
      .in('project_id', projectIds)
      .order('start_date', { nullsFirst: false })
      .order('position')
      .order('created_at')
      .overrideTypes<ScheduleItem[], { merge: false }>(),
  );
}

export async function addScheduleItem(
  item: Pick<
    ScheduleItem,
    'project_id' | 'title' | 'description' | 'start_date' | 'end_date' | 'phase_id' | 'parent_id'
  > & {
    created_by: string;
  },
) {
  check(await supabase().from('web_schedule_items').insert(item));
}

export async function updateScheduleItem(
  id: string,
  fields: Partial<Pick<ScheduleItem, 'title' | 'description' | 'start_date' | 'end_date' | 'status' | 'phase_id'>>,
) {
  check(await supabase().from('web_schedule_items').update(fields).eq('id', id));
}

export async function deleteScheduleItem(id: string) {
  check(await supabase().from('web_schedule_items').delete().eq('id', id));
}

// ---------- Módulos (fases) de proyectos grandes ----------
export type PhaseStatus = 'pendiente' | 'en_curso' | 'completado';

export const PHASE_STATUS_LABEL: Record<PhaseStatus, string> = {
  pendiente: 'Pendiente',
  en_curso: 'En curso',
  completado: 'Completado',
};

export interface ProjectPhase {
  id: string;
  project_id: string;
  title: string;
  description: string;
  position: number;
  status: PhaseStatus;
  started_on: string | null;
  completed_on: string | null;
}

/** Módulos de uno o varios proyectos, en orden (RLS: el cliente solo los ve si el cronograma está compartido). */
export async function listPhases(projectIds: string[]) {
  if (projectIds.length === 0) return [];
  return check(
    await supabase()
      .from('web_project_phases')
      .select('id,project_id,title,description,position,status,started_on,completed_on')
      .in('project_id', projectIds)
      .order('position')
      .order('created_at')
      .overrideTypes<ProjectPhase[], { merge: false }>(),
  );
}

export async function addPhase(
  p: Pick<ProjectPhase, 'project_id' | 'title' | 'description' | 'position' | 'status'> & {
    created_by: string;
  },
) {
  check(await supabase().from('web_project_phases').insert(p));
}

/** Al pasar a "completado", la base completa sus etapas y arranca el módulo siguiente. */
export async function updatePhase(
  id: string,
  fields: Partial<Pick<ProjectPhase, 'title' | 'description' | 'position' | 'status'>>,
) {
  check(await supabase().from('web_project_phases').update(fields).eq('id', id));
}

/** Borra el módulo; sus etapas quedan en el cronograma, sin módulo. */
export async function deletePhase(id: string) {
  check(await supabase().from('web_project_phases').delete().eq('id', id));
}

/** Reordena los módulos según la lista de ids. */
export async function reorderPhases(ids: string[]) {
  await Promise.all(ids.map((id, position) => updatePhase(id, { position })));
}

const STAGE_WEIGHT: Record<StageStatus, number> = { pendiente: 0, en_curso: 50, completada: 100 };

/**
 * Mismo cálculo que la base (web_recalc_progress): promedio de completada 100, en curso 50, pendiente 0,
 * contando solo etapas "hoja" (una etapa desglosada cuenta a través de sus sub-etapas) y los módulos sin etapas.
 */
export function stagesProgress(
  items: Pick<ScheduleItem, 'id' | 'status' | 'parent_id' | 'phase_id'>[],
  phases: Pick<ProjectPhase, 'id' | 'status'>[] = [],
) {
  const parents = new Set(items.map((i) => i.parent_id).filter(Boolean));
  const weights = items.filter((i) => !parents.has(i.id)).map((i) => STAGE_WEIGHT[i.status]);
  // Un módulo sin etapas cuenta como una etapa más (igual que web_project_progress).
  for (const f of phases) {
    if (!items.some((i) => i.phase_id === f.id)) weights.push(PHASE_WEIGHT[f.status]);
  }
  if (weights.length === 0) return null;
  return Math.round(weights.reduce((n, w) => n + w, 0) / weights.length);
}

const PHASE_WEIGHT: Record<PhaseStatus, number> = { pendiente: 0, en_curso: 50, completado: 100 };

/** Avance mostrado: un proyecto entregado siempre cuenta como 100 %. */
export function projectProgress(p: Pick<Project, 'status' | 'progress'>) {
  return p.status === 'entregado' ? 100 : p.progress;
}

/** Fecha 'YYYY-MM-DD' → texto corto en español, sin corrimientos de zona horaria. */
export function formatDay(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' });
}

// ---------- Configuración del envío (solo admin) ----------
export type SettingKey =
  | 'site_url'
  | 'notify_from'
  | 'payment_info'
  | 'company_name'
  | 'company_email'
  | 'company_phone'
  | 'company_web'
  | 'company_address'
  | 'company_tax_id'
  | 'default_currency';

export async function getSettings() {
  const rows = check(
    await supabase()
      .from('web_settings')
      .select('key,value')
      .overrideTypes<{ key: SettingKey; value: string }[], { merge: false }>(),
  );
  return Object.fromEntries(rows.map((r) => [r.key, r.value])) as Partial<Record<SettingKey, string>>;
}

/** Moneda para presupuestos y cobros nuevos (Configuración → Datos de la empresa). */
export async function getDefaultCurrency() {
  try {
    return (await getSettings()).default_currency || 'USD';
  } catch {
    return 'USD';
  }
}

/** Guarda un valor; vacío lo borra (vuelve al predeterminado). */
export async function saveSetting(key: SettingKey, value: string) {
  if (!value) {
    check(await supabase().from('web_settings').delete().eq('key', key));
    return;
  }
  check(await supabase().from('web_settings').upsert({ key, value }));
}

export interface EmailStatus {
  resend_configured: boolean;
  from: string;
  from_source: string;
  site_url: string;
  sent?: boolean;
  id?: string | null;
  error?: string;
}

/** Estado del envío o, con `to`, envía un correo de prueba (Edge Function web-email-test). */
export async function emailTest(to?: string): Promise<EmailStatus> {
  const { data, error } = await supabase().functions.invoke<EmailStatus>('web-email-test', {
    body: to ? { action: 'send', to } : {},
  });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const body = ctx ? ((await ctx.json().catch(() => null)) as EmailStatus | null) : null;
    if (body?.error) return body;
    throw new Error(error.message);
  }
  if (!data) throw new Error('No pudimos consultar el estado del envío.');
  return data;
}

// ---------- Alta de clientes (solo admin, vía Edge Function) ----------
export interface NewClient {
  email: string;
  full_name: string;
  company: string;
  phone: string;
  whatsapp_phone: string;
}
export interface NewClientResult {
  id: string;
  email: string;
  existing: boolean;
  password: string | null;
  emailed: boolean;
  email_error?: string | null;
}

export async function createClientAccount(c: NewClient): Promise<NewClientResult> {
  return invokeAccess({ ...c });
}

/** Nuevo acceso (contraseña temporal) para un usuario existente; opcionalmente lo envía por email. */
export async function resetAccess(id: string, sendEmail: boolean): Promise<NewClientResult> {
  return invokeAccess({ action: 'reset', id, send_email: sendEmail });
}

/**
 * Corrige el email (usuario de ingreso) de un usuario. Con sendAccess genera además
 * una contraseña temporal y la envía al email nuevo.
 */
export async function changeEmail(id: string, email: string, sendAccess: boolean): Promise<NewClientResult> {
  return invokeAccess({ action: 'email', id, email, send_access: sendAccess });
}

async function invokeAccess(body: Record<string, unknown>): Promise<NewClientResult> {
  const { data, error } = await supabase().functions.invoke<NewClientResult>('web-create-client', { body });
  if (error) {
    // El cuerpo del error trae el mensaje en español de la función.
    const ctx = (error as { context?: Response }).context;
    const body = ctx ? ((await ctx.json().catch(() => null)) as { error?: string } | null) : null;
    throw new Error(body?.error ?? error.message);
  }
  if (!data) throw new Error('No pudimos crear el cliente.');
  return data;
}

// ---------- Enlaces compartidos ----------
export async function listProjectLinks(projectId: string) {
  return check(
    await supabase()
      .from('web_project_links')
      .select('*')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .overrideTypes<ProjectLink[], { merge: false }>(),
  );
}

// ---------- Documentos y diagramas ----------
const DOCS_BUCKET = 'web-documentos';
export const MAX_DOC_BYTES = 5 * 1024 * 1024;

export async function listDocuments(projectId: string) {
  return check(
    await supabase()
      .from('web_project_documents')
      .select('*')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .overrideTypes<ProjectDocument[], { merge: false }>(),
  );
}

type NewDocument = Pick<ProjectDocument, 'project_id' | 'title' | 'description' | 'shared'> & { added_by: string };

export async function addDocumentLink(d: NewDocument & { url: string }) {
  const row = check(
    await supabase()
      .from('web_project_documents')
      .insert({ ...d, kind: 'enlace' })
      .select('id')
      .single<{ id: string }>(),
  );
  return row.id;
}

/** Sube un HTML (por ejemplo, un artefacto descargado de Claude) al almacenamiento privado. */
export async function addDocumentHtml(d: NewDocument, file: File) {
  if (!/\.html?$/i.test(file.name) && file.type !== 'text/html') throw new Error('El archivo debe ser .html.');
  if (file.size === 0) throw new Error('El archivo está vacío.');
  if (file.size > MAX_DOC_BYTES) throw new Error('El archivo supera los 5 MB.');
  const path = `${d.project_id}/${crypto.randomUUID()}.html`;
  const sb = supabase();
  const up = await sb.storage.from(DOCS_BUCKET).upload(path, file, { contentType: 'text/html', upsert: false });
  if (up.error) throw new Error(`No pudimos subir el archivo: ${up.error.message}`);
  const res = await sb
    .from('web_project_documents')
    .insert({ ...d, kind: 'html', storage_path: path, size_bytes: file.size })
    .select('id')
    .single();
  if (res.error || !res.data) {
    await sb.storage.from(DOCS_BUCKET).remove([path]);
    throw new Error(res.error?.message ?? 'No pudimos guardar el documento.');
  }
  return (res.data as { id: string }).id;
}

// ---------- Comentarios sobre documentos y flujos ----------
export type DocCommentKind = 'consulta' | 'cambio' | 'comentario';

export const DOC_COMMENT_KIND_LABEL: Record<DocCommentKind, string> = {
  consulta: 'Consulta',
  cambio: 'Cambio solicitado',
  comentario: 'Comentario',
};

export interface DocComment {
  id: string;
  document_id: string;
  parent_id: string | null;
  author_id: string | null;
  kind: DocCommentKind;
  body: string;
  pos_x: number | null;
  pos_y: number | null;
  anchor_label: string;
  resolved: boolean;
  created_at: string;
  author: Pick<Profile, 'full_name' | 'role'> | null;
}

export async function listDocComments(documentId: string) {
  return check(
    await supabase()
      .from('web_document_comments')
      .select('*, author:web_profiles(full_name,role)')
      .eq('document_id', documentId)
      .order('created_at', { ascending: true })
      .overrideTypes<DocComment[], { merge: false }>(),
  );
}

export async function addDocComment(
  c: Pick<DocComment, 'document_id' | 'kind' | 'body'> & {
    author_id: string;
    parent_id?: string | null;
    pos_x?: number | null;
    pos_y?: number | null;
    anchor_label?: string;
  },
) {
  check(await supabase().from('web_document_comments').insert(c));
}

export async function setDocCommentResolved(id: string, resolved: boolean) {
  check(await supabase().from('web_document_comments').update({ resolved }).eq('id', id));
}

export async function deleteDocComment(id: string) {
  check(await supabase().from('web_document_comments').delete().eq('id', id));
}

export type SharedKind = 'documento' | 'enlace' | 'cronograma' | 'presupuesto' | 'pruebas';

/** Encola un aviso por email al cliente sobre algo ya compartido (documento, enlace o cronograma). */
export async function notifyShared(kind: SharedKind, id: string) {
  check(await supabase().rpc('web_notify_shared', { p_kind: kind, p_id: id }));
}

export async function setDocumentShared(id: string, shared: boolean) {
  check(await supabase().from('web_project_documents').update({ shared }).eq('id', id));
}

export async function deleteDocument(doc: ProjectDocument) {
  check(await supabase().from('web_project_documents').delete().eq('id', doc.id));
  if (doc.storage_path) await supabase().storage.from(DOCS_BUCKET).remove([doc.storage_path]);
}

export async function loadDocumentHtml(path: string) {
  const { data, error } = await supabase().storage.from(DOCS_BUCKET).download(path);
  if (error || !data) throw new Error('No pudimos abrir el documento.');
  return data.text();
}

export async function addProjectLink(l: Pick<ProjectLink, 'project_id' | 'added_by' | 'title' | 'url'>) {
  check(await supabase().from('web_project_links').insert(l));
}

export async function deleteProjectLink(id: string) {
  check(await supabase().from('web_project_links').delete().eq('id', id));
}

// ---------- Registro de notificaciones (solo admin) ----------
export async function listNotifications(limit = 100) {
  return check(
    await supabase()
      .from('web_notifications')
      .select('id,event,status,attempts,last_error,created_at,sent_at,recipient:web_profiles(full_name,email)')
      .order('created_at', { ascending: false })
      .limit(limit)
      .overrideTypes<NotificationRow[], { merge: false }>(),
  );
}

/** Vuelve a poner en cola los avisos con error (todos o los indicados). Devuelve cuántos. */
export async function retryNotifications(ids?: string[]) {
  return check(await supabase().rpc('web_retry_notifications', ids ? { p_ids: ids } : {})) as number;
}

// ---------- Solicitudes de contacto ----------
export async function sendContactRequest(r: Pick<Lead, 'name' | 'company' | 'email' | 'message' | 'whatsapp_phone'>) {
  // Sin .select(): el público puede insertar pero no leer.
  check(await supabase().from('web_contact_requests').insert(r));
}

export async function listLeads(status?: LeadStatus) {
  let q = supabase().from('web_contact_requests').select('*').order('created_at', { ascending: false });
  if (status) q = q.eq('status', status);
  return check(await q.overrideTypes<Lead[], { merge: false }>());
}

export async function updateLead(id: string, status: LeadStatus, handledBy: string) {
  check(await supabase().from('web_contact_requests').update({ status, handled_by: handledBy }).eq('id', id));
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('es', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

// ---------- Datos de la empresa (encabezado de PDF y presupuestos) ----------
export interface CompanyInfo {
  name?: string;
  email?: string;
  phone?: string;
  web?: string;
  address?: string;
  tax_id?: string;
}

export async function getCompanyInfo() {
  return (check(await supabase().rpc('web_company_info')) ?? {}) as CompanyInfo;
}
