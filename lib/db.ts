// Consultas del portal. Todas pasan por RLS: cada rol solo obtiene lo que la base le permite.
import { supabase } from './supabase';

export type Role = 'admin' | 'funcionario' | 'cliente';
export type ProjectStatus =
  | 'solicitado'
  | 'en_analisis'
  | 'en_desarrollo'
  | 'en_revision'
  | 'entregado'
  | 'cancelado';
export type LeadStatus = 'nuevo' | 'contactado' | 'convertido' | 'descartado';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  company: string;
  phone: string;
  role: Role;
  active: boolean;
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
  created_at: string;
  updated_at: string;
  client?: Pick<Profile, 'full_name' | 'email' | 'company'> | null;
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
  status: LeadStatus;
  handled_by: string | null;
  created_at: string;
}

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
  '*, client:web_profiles!web_projects_client_id_fkey(full_name,email,company), assignee:web_profiles!web_projects_assigned_to_fkey(full_name,email)';

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

// ---------- Perfil ----------
export async function getMyProfile(userId: string) {
  return check(await supabase().from('web_profiles').select('*').eq('id', userId).maybeSingle<Profile>());
}

export async function updateMyProfile(userId: string, fields: Pick<Profile, 'full_name' | 'company' | 'phone'>) {
  check(await supabase().from('web_profiles').update(fields).eq('id', userId));
}

// ---------- Usuarios (staff lee, admin edita) ----------
export async function listProfiles(role?: Role) {
  let q = supabase().from('web_profiles').select('*').order('created_at', { ascending: false });
  if (role) q = q.eq('role', role);
  return check(await q.overrideTypes<Profile[], { merge: false }>());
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

export async function updateProject(id: string, fields: Partial<Pick<Project, 'status' | 'assigned_to'>>) {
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

// ---------- Solicitudes de contacto ----------
export async function sendContactRequest(r: Pick<Lead, 'name' | 'company' | 'email' | 'message'>) {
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
  return new Date(iso).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' });
}
