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

/** Datos de contacto de cualquier usuario (RLS: solo admin). El email no se edita: es el usuario de ingreso. */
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
  start_date: string; // YYYY-MM-DD
  end_date: string;
  status: StageStatus;
  position: number;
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
      .select('id,project_id,title,description,start_date,end_date,status,position')
      .in('project_id', projectIds)
      .order('start_date')
      .order('position')
      .overrideTypes<ScheduleItem[], { merge: false }>(),
  );
}

export async function addScheduleItem(
  item: Pick<ScheduleItem, 'project_id' | 'title' | 'description' | 'start_date' | 'end_date'> & { created_by: string },
) {
  check(await supabase().from('web_schedule_items').insert(item));
}

export async function updateScheduleItem(
  id: string,
  fields: Partial<Pick<ScheduleItem, 'title' | 'description' | 'start_date' | 'end_date' | 'status'>>,
) {
  check(await supabase().from('web_schedule_items').update(fields).eq('id', id));
}

export async function deleteScheduleItem(id: string) {
  check(await supabase().from('web_schedule_items').delete().eq('id', id));
}

const STAGE_WEIGHT: Record<StageStatus, number> = { pendiente: 0, en_curso: 50, completada: 100 };

/** Mismo cálculo que la base (web_recalc_progress): promedio de completada 100, en curso 50, pendiente 0. */
export function stagesProgress(items: Pick<ScheduleItem, 'status'>[]) {
  if (items.length === 0) return null;
  return Math.round(items.reduce((n, i) => n + STAGE_WEIGHT[i.status], 0) / items.length);
}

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
export type SettingKey = 'site_url' | 'notify_from';

export async function getSettings() {
  const rows = check(
    await supabase()
      .from('web_settings')
      .select('key,value')
      .overrideTypes<{ key: SettingKey; value: string }[], { merge: false }>(),
  );
  return Object.fromEntries(rows.map((r) => [r.key, r.value])) as Partial<Record<SettingKey, string>>;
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
