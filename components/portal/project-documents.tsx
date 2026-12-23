'use client';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { Eye, EyeOff, ExternalLink, FileCode2, MessagesSquare, Plus, Trash2 } from 'lucide-react';
import {
  notifyShared,
  addDocumentHtml,
  addDocumentLink,
  deleteDocument,
  formatDate,
  listDocuments,
  setDocumentShared,
  type DocumentKind,
  type Profile,
  type Project,
  type ProjectDocument,
} from '@/lib/db';
import { text } from '@/lib/form';
import { DocumentWorkspace } from './document-workspace';
import { NotifyClient } from './notify-client';

/** Documentos y diagramas del proyecto: HTML privado (p. ej. un artefacto de Claude) o enlaces públicos. */
export function ProjectDocuments({ project, me }: { project: Project; me: Profile }) {
  const isStaff = me.role !== 'cliente';
  const [docs, setDocs] = useState<ProjectDocument[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<DocumentKind>('html');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<ProjectDocument | null>(null);

  const load = useCallback(async () => {
    try {
      setDocs(await listDocuments(project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar los documentos.');
    }
  }, [project.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function add(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const base = {
      project_id: project.id,
      added_by: me.id,
      title: text(f, 'title'),
      description: text(f, 'description'),
      shared: f.get('shared') === 'on',
    };
    const notifyEmail = base.shared && f.get('notify_email') === 'on';
    setError('');
    setBusy(true);
    try {
      let id: string;
      if (kind === 'html') {
        const file = f.get('file');
        if (!(file instanceof File) || !file.name) throw new Error('Elige el archivo .html.');
        id = await addDocumentHtml(base, file);
      } else {
        let url = text(f, 'url');
        if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
        if (!/^https:\/\//i.test(url)) throw new Error('El enlace debe empezar con https://');
        id = await addDocumentLink({ ...base, url });
      }
      setAdding(false);
      await load();
      if (notifyEmail) {
        try {
          await notifyShared('documento', id);
        } catch (err) {
          setError(`Documento guardado, pero no se envió el email: ${err instanceof Error ? err.message : ''}`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar el documento.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleShared(d: ProjectDocument) {
    setError('');
    setDocs((cur) => cur?.map((x) => (x.id === d.id ? { ...x, shared: !d.shared } : x)) ?? cur);
    try {
      await setDocumentShared(d.id, !d.shared);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos actualizar el documento.');
      await load();
    }
  }

  async function remove(d: ProjectDocument) {
    if (!window.confirm(`¿Eliminar "${d.title}"? El cliente dejará de verlo.`)) return;
    try {
      await deleteDocument(d);
      if (viewing?.id === d.id) setViewing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos eliminar el documento.');
    }
  }

  return (
    <div className="links docs">
      <div className="links-head">
        <h4 className="detail-h">Documentos y diagramas</h4>
        {isStaff && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding((v) => !v)}>
            <Plus size={15} /> Agregar documento
          </button>
        )}
      </div>

      {adding && (
        <form className="docs-form" onSubmit={add}>
          <fieldset className="docs-kind">
            <legend className="sr-only">Tipo de documento</legend>
            <label className="check">
              <input type="radio" name="kind" checked={kind === 'html'} onChange={() => setKind('html')} /> Archivo HTML
              (privado)
            </label>
            <label className="check">
              <input type="radio" name="kind" checked={kind === 'enlace'} onChange={() => setKind('enlace')} /> Enlace
              público
            </label>
          </fieldset>
          <p className="muted small">
            {kind === 'html'
              ? 'En Claude, abre el artefacto y descárgalo como .html (máx. 5 MB). Solo lo verá el cliente de este proyecto, dentro de su portal.'
              : 'En Claude, publica el artefacto y copia su enlace. Ojo: cualquiera que tenga ese enlace podrá verlo.'}
          </p>
          <label className="field">
            <span>Nombre</span>
            <input
              name="title"
              required
              minLength={2}
              maxLength={160}
              placeholder="Ej.: Flujograma del proceso de ventas"
            />
          </label>
          {kind === 'html' ? (
            <label className="field">
              <span>Archivo .html</span>
              <input name="file" type="file" accept=".html,.htm,text/html" required />
            </label>
          ) : (
            <label className="field">
              <span>Enlace</span>
              <input
                name="url"
                required
                maxLength={2000}
                inputMode="url"
                placeholder="https://claude.ai/public/artifacts/…"
              />
            </label>
          )}
          <label className="field span-2">
            <span>Descripción (opcional)</span>
            <textarea name="description" rows={2} maxLength={1000} />
          </label>
          <label className="check span-2">
            <input type="checkbox" name="shared" defaultChecked /> Compartir ahora con el cliente
          </label>
          <label className="check span-2">
            <input type="checkbox" name="notify_email" defaultChecked /> Avisarle por email (para WhatsApp, usa el botón
            del documento después de guardarlo)
          </label>
          <div className="form-actions span-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? 'Guardando…' : 'Guardar documento'}
            </button>
          </div>
        </form>
      )}

      {docs === null ? (
        !error && <p className="muted">Cargando…</p>
      ) : docs.length === 0 ? (
        <p className="muted">
          {isStaff ? 'Todavía no agregaste documentos a este proyecto.' : 'Aún no hay documentos compartidos.'}
        </p>
      ) : (
        <ul className="docs-list">
          {docs.map((d) => (
            <li key={d.id} className={d.shared ? '' : 'is-private'}>
              <div className="docs-info">
                <strong>{d.title}</strong>
                {d.description && <span className="muted small">{d.description}</span>}
                <span className="muted small">
                  {d.kind === 'html' ? 'Documento interactivo' : 'Enlace externo'} · {formatDate(d.created_at)}
                  {isStaff && (d.shared ? ' · Visible para el cliente' : ' · Solo equipo')}
                </span>
              </div>
              <div className="docs-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-expanded={viewing?.id === d.id}
                  onClick={() => setViewing(viewing?.id === d.id ? null : d)}
                >
                  {d.kind === 'html' ? <FileCode2 size={15} /> : <MessagesSquare size={15} />}{' '}
                  {d.kind === 'html' ? 'Ver y comentar' : 'Comentarios'}
                </button>
                {d.kind === 'enlace' && (
                  <a className="btn btn-ghost btn-sm" href={d.url ?? '#'} target="_blank" rel="noopener noreferrer">
                    <ExternalLink size={15} /> Abrir
                  </a>
                )}
                {isStaff && d.shared && <NotifyClient project={project} kind="documento" id={d.id} label={d.title} />}
                {isStaff && (
                  <>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={d.shared ? `Dejar de compartir ${d.title}` : `Compartir ${d.title} con el cliente`}
                      title={d.shared ? 'Dejar de compartir' : 'Compartir con el cliente'}
                      onClick={() => void toggleShared(d)}
                    >
                      {d.shared ? <Eye size={15} /> : <EyeOff size={15} />}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Eliminar ${d.title}`}
                      onClick={() => void remove(d)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {viewing && (
        <DocumentWorkspace key={viewing.id} doc={viewing} project={project} me={me} onClose={() => setViewing(null)} />
      )}

      {error && (
        <p className="form-msg form-msg-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
