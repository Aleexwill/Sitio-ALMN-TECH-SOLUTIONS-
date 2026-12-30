'use client';
import { ProjectQuotes } from '@/components/portal/quotes';
import { ProjectTests } from '@/components/portal/tests';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import {
  PROJECT_STATUS_LABEL,
  ROLE_LABEL,
  addProjectUpdate,
  formatDate,
  listProjectUpdates,
  updateProject,
  type Profile,
  type Project,
  type ProjectStatus,
  type ProjectUpdate,
} from '@/lib/db';
import { text } from '@/lib/form';
import { ProjectDocuments } from './project-documents';
import { ProjectLinks, WhatsAppNotify } from './project-links';
import { ProjectSchedule } from './schedule';

const STATUSES = Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[];

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return <span className={`status status-${status}`}>{PROJECT_STATUS_LABEL[status]}</span>;
}

/**
 * Detalle de un proyecto con su bitácora.
 * Staff: cambia estado, asigna responsable y puede dejar notas internas.
 * Cliente: ve las novedades públicas y comenta.
 */
export function ProjectDetail({
  project,
  me,
  staff = [],
  onChanged,
}: {
  project: Project;
  me: Profile;
  staff?: Profile[];
  onChanged: () => void;
}) {
  const isStaff = me.role !== 'cliente';
  const [updates, setUpdates] = useState<ProjectUpdate[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setUpdates(await listProjectUpdates(project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar la bitácora.');
    }
  }, [project.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function change(fields: Parameters<typeof updateProject>[1]) {
    setError('');
    try {
      await updateProject(project.id, fields);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos guardar el cambio.');
    }
  }

  async function post(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const body = text(data, 'body');
    if (!body) return;
    setBusy(true);
    setError('');
    try {
      await addProjectUpdate({
        project_id: project.id,
        author_id: me.id,
        body,
        internal: data.get('internal') === 'on',
      });
      form.reset();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos publicar la novedad.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="detail">
      <div className="detail-meta">
        {isStaff && project.client && (
          <p>
            <span>Cliente</span>
            {project.client.full_name || project.client.email}
            {project.client.company && ` · ${project.client.company}`}
          </p>
        )}
        {project.service && (
          <p>
            <span>Servicio</span>
            {project.service}
          </p>
        )}
        <p>
          <span>Creado</span>
          {formatDate(project.created_at)}
        </p>
        {!isStaff && (
          <p>
            <span>Responsable</span>
            {project.assignee?.full_name || project.assignee?.email || 'Por asignar'}
          </p>
        )}
      </div>

      {project.description && <p className="detail-desc">{project.description}</p>}

      {isStaff && (
        <div className="detail-controls">
          <label className="field">
            <span>Estado</span>
            <select value={project.status} onChange={(e) => void change({ status: e.target.value as ProjectStatus })}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {PROJECT_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Responsable</span>
            <select
              value={project.assigned_to ?? ''}
              onChange={(e) => void change({ assigned_to: e.target.value || null })}
            >
              <option value="">Sin asignar</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name || s.email} ({ROLE_LABEL[s.role]})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {isStaff && (
        <div className="detail-wa">
          <WhatsAppNotify project={project} />
        </div>
      )}

      {isStaff && <ProjectQuotes project={project} me={me} />}

      <ProjectSchedule project={project} me={me} onChanged={onChanged} />
      {isStaff && <ProjectTests project={project} me={me} />}

      <ProjectDocuments project={project} me={me} />
      <ProjectLinks project={project} me={me} />

      <h4 className="detail-h">Bitácora</h4>
      {updates === null ? (
        <p className="muted">Cargando…</p>
      ) : updates.length === 0 ? (
        <p className="muted">Todavía no hay novedades en este proyecto.</p>
      ) : (
        <ol className="timeline">
          {updates.map((u) => (
            <li key={u.id} className={u.internal ? 'is-internal' : ''}>
              <div className="timeline-head">
                <strong>{u.author?.full_name || u.author?.email || 'Equipo ALMN'}</strong>
                {u.author && <small>{ROLE_LABEL[u.author.role]}</small>}
                {u.internal && <small className="tag-internal">Nota interna</small>}
                <time>{formatDate(u.created_at)}</time>
              </div>
              <p>{u.body}</p>
            </li>
          ))}
        </ol>
      )}

      {project.status !== 'cancelado' && (
        <form className="detail-post" onSubmit={post}>
          <label className="field">
            <span>{isStaff ? 'Nueva novedad' : 'Escribir al equipo'}</span>
            <textarea name="body" rows={3} required maxLength={4000} />
          </label>
          <div className="detail-post-actions">
            {isStaff && (
              <label className="check">
                <input type="checkbox" name="internal" /> Nota interna (el cliente no la ve)
              </label>
            )}
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? 'Publicando…' : 'Publicar'}
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="form-msg form-msg-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
