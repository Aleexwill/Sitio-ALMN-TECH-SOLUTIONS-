'use client';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { ExternalLink, MessageCircle, Plus, Trash2 } from 'lucide-react';
import {
  PROJECT_STATUS_LABEL,
  addProjectLink,
  deleteProjectLink,
  formatDate,
  listProjectLinks,
  type Profile,
  type Project,
  type ProjectLink,
} from '@/lib/db';
import { text } from '@/lib/form';
import { portalProjectUrl, whatsappUrl } from '@/lib/whatsapp';
import { NotifyClient } from './notify-client';

/** Enlaces compartidos del proyecto: el cliente los ve, el equipo los agrega y elimina. */
export function ProjectLinks({ project, me }: { project: Project; me: Profile }) {
  const isStaff = me.role !== 'cliente';
  const [links, setLinks] = useState<ProjectLink[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setLinks(await listProjectLinks(project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar los enlaces.');
    }
  }, [project.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    let url = text(data, 'url');
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    setError('');
    try {
      await addProjectLink({ project_id: project.id, added_by: me.id, title: text(data, 'title'), url });
      setAdding(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar el enlace.');
    }
  }

  async function remove(l: ProjectLink) {
    if (!window.confirm(`¿Eliminar el enlace "${l.title}"?`)) return;
    try {
      await deleteProjectLink(l.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos eliminar el enlace.');
    }
  }

  return (
    <div className="links">
      <div className="links-head">
        <h4 className="detail-h">Enlaces compartidos</h4>
        {isStaff && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding((v) => !v)}>
            <Plus size={15} /> Agregar enlace
          </button>
        )}
      </div>

      {adding && (
        <form className="links-form" onSubmit={add}>
          <label className="field">
            <span>Nombre</span>
            <input name="title" required minLength={2} maxLength={120} placeholder="Ej.: Prototipo navegable" />
          </label>
          <label className="field">
            <span>URL</span>
            <input name="url" required maxLength={2000} inputMode="url" placeholder="https://…" />
          </label>
          <button type="submit" className="btn btn-primary btn-sm">
            Compartir con el cliente
          </button>
        </form>
      )}

      {links === null ? (
        <p className="muted">Cargando…</p>
      ) : links.length === 0 ? (
        <p className="muted">
          {isStaff ? 'Todavía no compartiste enlaces en este proyecto.' : 'Aún no hay enlaces compartidos.'}
        </p>
      ) : (
        <ul className="links-list">
          {links.map((l) => (
            <li key={l.id}>
              <a href={l.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={15} /> {l.title}
              </a>
              <time className="muted">{formatDate(l.created_at)}</time>
              {isStaff && <NotifyClient project={project} kind="enlace" id={l.id} label={l.title} />}
              {isStaff && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Eliminar ${l.title}`}
                  onClick={() => void remove(l)}
                >
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="form-msg form-msg-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Botón gratuito: abre WhatsApp con el aviso y el enlace al portal ya escritos. */
export function WhatsAppNotify({ project }: { project: Project }) {
  const client = project.client;
  const phone = client?.notify_whatsapp ? client.whatsapp_phone : '';
  const firstName = (client?.full_name || '').split(' ')[0];
  const message =
    `Hola${firstName ? ` ${firstName}` : ''}, te escribimos de ALMN Projects. ` +
    `Hay novedades en tu proyecto "${project.title}" (estado: ${PROJECT_STATUS_LABEL[project.status]}). ` +
    `Puedes verlas aquí: ${portalProjectUrl(project.id)}`;

  if (!phone) {
    return (
      <p className="muted small wa-hint">
        <MessageCircle size={15} /> El cliente no activó los avisos por WhatsApp en su portal.
      </p>
    );
  }
  return (
    <a className="btn btn-wa btn-sm" href={whatsappUrl(phone, message)} target="_blank" rel="noopener noreferrer">
      <MessageCircle size={16} /> Avisar por WhatsApp
    </a>
  );
}
