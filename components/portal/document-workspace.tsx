'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { Check, ExternalLink, MapPin, Maximize2, MessageCircle, RotateCcw, Trash2, X } from 'lucide-react';
import {
  DOC_COMMENT_KIND_LABEL,
  addDocComment,
  deleteDocComment,
  formatDate,
  listDocComments,
  loadDocumentHtml,
  setDocCommentResolved,
  type DocComment,
  type DocCommentKind,
  type Profile,
  type Project,
  type ProjectDocument,
} from '@/lib/db';
import { text } from '@/lib/form';
import { whatsappUrl } from '@/lib/whatsapp';

interface Point {
  x: number;
  y: number;
  label: string;
}

/**
 * Script que se agrega al HTML dentro del iframe aislado: permite marcar un punto del flujo (clic)
 * y dibuja los pines de los comentarios. Solo se comunica con el portal por postMessage.
 */
const BRIDGE = `<script>(function(){
var picking=false,pins=[],layer=null;
function size(){var d=document.documentElement,b=document.body;return{w:Math.max(d.scrollWidth,b?b.scrollWidth:0,1),h:Math.max(d.scrollHeight,b?b.scrollHeight:0,1)};}
function clean(s){return(s||'').replace(/\\s+/g,' ').trim();}
function label(t){var el=t;while(el&&el!==document.body&&el!==document.documentElement){var s=clean(el.textContent);if(s){return s.length>160?(el===t?s.slice(0,157)+'...':''):s;}el=el.parentElement;}return '';}
function draw(){if(!layer){layer=document.createElement('div');layer.style.cssText='position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647';document.documentElement.appendChild(layer);}
layer.innerHTML='';var s=size();pins.forEach(function(p){var m=document.createElement('button');m.type='button';m.textContent=String(p.n);m.title='Comentario '+p.n;
m.style.cssText='position:absolute;left:'+(p.x/100*s.w-13)+'px;top:'+(p.y/100*s.h-26)+'px;width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(0);border:2px solid #fff;background:'+(p.active?'#ff8a00':p.resolved?'#6b7a8c':'#1a8cff')+';color:#fff;font:700 12px/22px Arial,sans-serif;text-align:center;padding:0;margin:0;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,.4)';
m.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();parent.postMessage({type:'almn-pin',id:p.id},'*');});layer.appendChild(m);});}
document.addEventListener('click',function(e){if(!picking)return;e.preventDefault();e.stopPropagation();var s=size();
parent.postMessage({type:'almn-picked',x:Math.min(100,Math.max(0,e.pageX/s.w*100)),y:Math.min(100,Math.max(0,e.pageY/s.h*100)),label:label(e.target)},'*');},true);
window.addEventListener('message',function(e){if(e.source!==parent)return;var d=e.data;if(!d||d.type!=='almn-state')return;picking=!!d.picking;
document.documentElement.style.cursor=picking?'crosshair':'';pins=Array.isArray(d.pins)?d.pins:[];draw();});
window.addEventListener('resize',draw);window.addEventListener('load',function(){parent.postMessage({type:'almn-ready'},'*');});
parent.postMessage({type:'almn-ready'},'*');})();</script>`;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : null);

/** Documento abierto: el flujo (si es HTML) con pines + el hilo de consultas, cambios y comentarios. */
export function DocumentWorkspace({
  doc,
  project,
  me,
  onClose,
}: {
  doc: ProjectDocument;
  project: Project;
  me: Profile;
  onClose: () => void;
}) {
  const isStaff = me.role !== 'cliente';
  const isHtml = doc.kind === 'html' && !!doc.storage_path;
  const [html, setHtml] = useState<string | null>(null);
  const [comments, setComments] = useState<DocComment[] | null>(null);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [point, setPoint] = useState<Point | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);

  const load = useCallback(async () => {
    try {
      setComments(await listDocComments(doc.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar los comentarios.');
    }
  }, [doc.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!doc.storage_path) return;
    let alive = true;
    loadDocumentHtml(doc.storage_path)
      .then((t) => alive && setHtml(t))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : 'No pudimos abrir el documento.'));
    return () => {
      alive = false;
    };
  }, [doc.storage_path]);

  const threads = useMemo(() => {
    const roots = (comments ?? []).filter((c) => !c.parent_id);
    return roots.map((c, i) => ({
      root: c,
      n: i + 1,
      replies: (comments ?? []).filter((r) => r.parent_id === c.id),
    }));
  }, [comments]);

  const pins = useMemo(
    () =>
      threads
        .filter((t) => t.root.pos_x !== null && t.root.pos_y !== null && (showResolved || !t.root.resolved))
        .map((t) => ({
          id: t.root.id,
          n: t.n,
          x: Number(t.root.pos_x),
          y: Number(t.root.pos_y),
          resolved: t.root.resolved,
          active: t.root.id === active,
        })),
    [threads, active, showResolved],
  );

  const sendState = useCallback(() => {
    frame.current?.contentWindow?.postMessage({ type: 'almn-state', picking, pins }, '*');
  }, [picking, pins]);

  useEffect(() => {
    sendState();
  }, [sendState]);

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data as { type?: unknown; x?: unknown; y?: unknown; label?: unknown; id?: unknown };
      if (d?.type === 'almn-ready') sendState();
      if (d?.type === 'almn-picked') {
        const x = num(d.x);
        const y = num(d.y);
        if (x === null || y === null) return;
        setPoint({ x, y, label: typeof d.label === 'string' ? d.label.slice(0, 200) : '' });
        setPicking(false);
        setReplyTo(null);
      }
      if (d?.type === 'almn-pin' && typeof d.id === 'string') {
        setActive(d.id);
        list.current?.querySelector(`[data-id="${CSS.escape(d.id)}"]`)?.scrollIntoView({ block: 'nearest' });
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [sendState]);

  async function submit(e: SyntheticEvent<HTMLFormElement>, parentId: string | null) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const body = text(f, 'body');
    if (!body) return;
    setBusy(true);
    setError('');
    try {
      await addDocComment({
        document_id: doc.id,
        author_id: me.id,
        parent_id: parentId,
        kind: parentId ? 'comentario' : ((f.get('kind') as DocCommentKind) ?? 'comentario'),
        body,
        pos_x: parentId ? null : (point?.x ?? null),
        pos_y: parentId ? null : (point?.y ?? null),
        anchor_label: parentId ? '' : (point?.label ?? ''),
      });
      form.reset();
      setPoint(null);
      setReplyTo(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar el comentario.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleResolved(c: DocComment) {
    try {
      await setDocCommentResolved(c.id, !c.resolved);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos actualizar el comentario.');
    }
  }

  async function remove(c: DocComment) {
    if (!window.confirm('¿Eliminar este comentario?')) return;
    try {
      await deleteDocComment(c.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos eliminar el comentario.');
    }
  }

  const author = (c: DocComment) =>
    c.author_id === me.id
      ? 'Tú'
      : c.author?.full_name ||
        (c.author_id === project.client_id ? project.client?.full_name || 'Cliente' : 'Equipo ALMN');
  const clientPhone = project.client?.notify_whatsapp ? project.client.whatsapp_phone : '';
  const portalUrl = `${window.location.origin}/portal?proyecto=${encodeURIComponent(project.id)}`;
  const visible = threads.filter((t) => showResolved || !t.root.resolved);
  const resolvedCount = threads.length - threads.filter((t) => !t.root.resolved).length;

  return (
    <div className={`doc-workspace${isHtml ? '' : ' is-link'}`} ref={box}>
      <div className="doc-viewer-bar">
        <strong>{doc.title}</strong>
        <div>
          {doc.kind === 'enlace' && doc.url && (
            <a className="btn btn-ghost btn-xs" href={doc.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={14} /> Abrir enlace
            </a>
          )}
          {isHtml && (
            <button
              type="button"
              className="icon-btn"
              aria-label="Pantalla completa"
              onClick={() => void box.current?.requestFullscreen?.()}
            >
              <Maximize2 size={15} />
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Cerrar documento" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="doc-workspace-body">
        {isHtml && (
          <div className={`doc-frame${picking ? ' is-picking' : ''}`}>
            {picking && (
              <p className="doc-pick-hint" role="status">
                Haz clic en la parte del flujo que quieres comentar.{' '}
                <button type="button" className="link-btn" onClick={() => setPicking(false)}>
                  Cancelar
                </button>
              </p>
            )}
            {html === null ? (
              !error && <p className="muted doc-viewer-loading">Cargando documento…</p>
            ) : (
              <iframe
                ref={frame}
                title={doc.title}
                srcDoc={html + BRIDGE}
                sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals"
                referrerPolicy="no-referrer"
                onLoad={sendState}
              />
            )}
          </div>
        )}

        <aside className="doc-thread" aria-label="Consultas y comentarios">
          <div className="doc-thread-head">
            <h5>Consultas y comentarios</h5>
            {resolvedCount > 0 && (
              <label className="check small">
                <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Ver
                resueltos ({resolvedCount})
              </label>
            )}
          </div>

          <form className="doc-comment-form" onSubmit={(e) => void submit(e, null)}>
            <label className="field">
              <span>Tipo</span>
              <select name="kind" defaultValue={isStaff ? 'consulta' : 'cambio'}>
                {(Object.keys(DOC_COMMENT_KIND_LABEL) as DocCommentKind[]).map((k) => (
                  <option key={k} value={k}>
                    {DOC_COMMENT_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            {isHtml && (
              <div className="doc-point">
                {point ? (
                  <span className="doc-point-set">
                    <MapPin size={14} /> {point.label ? `“${point.label}”` : 'Punto marcado en el flujo'}
                    <button type="button" className="link-btn" onClick={() => setPoint(null)}>
                      Quitar
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => setPicking((v) => !v)}
                    aria-pressed={picking}
                  >
                    <MapPin size={14} /> {picking ? 'Eligiendo… (clic en el flujo)' : 'Marcar en el flujo'}
                  </button>
                )}
              </div>
            )}
            <label className="field">
              <span>{isStaff ? 'Mensaje para el cliente' : '¿Qué quieres consultar o modificar?'}</span>
              <textarea name="body" rows={3} required maxLength={2000} />
            </label>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? 'Enviando…' : 'Publicar'}
            </button>
            <small className="muted">
              {isStaff ? 'Le avisamos al cliente por email.' : 'Le avisamos al equipo por email.'}
            </small>
          </form>

          {error && (
            <p className="form-msg form-msg-error" role="alert">
              {error}
            </p>
          )}

          {comments === null ? (
            !error && <p className="muted">Cargando…</p>
          ) : visible.length === 0 ? (
            <p className="muted small">
              {threads.length === 0 ? 'Todavía no hay comentarios en este documento.' : 'No hay comentarios abiertos.'}
            </p>
          ) : (
            <ol className="doc-comments" ref={list}>
              {visible.map(({ root, n, replies }) => (
                <li
                  key={root.id}
                  data-id={root.id}
                  className={`${root.id === active ? 'is-active' : ''}${root.resolved ? ' is-resolved' : ''}`}
                >
                  <button type="button" className="doc-comment-main" onClick={() => setActive(root.id)}>
                    <span className="doc-pin-n">{n}</span>
                    <span className={`doc-kind doc-kind-${root.kind}`}>{DOC_COMMENT_KIND_LABEL[root.kind]}</span>
                    {root.resolved && <span className="doc-kind">Resuelto</span>}
                  </button>
                  {root.anchor_label && <q className="doc-anchor">{root.anchor_label}</q>}
                  <p className="doc-body">{root.body}</p>
                  <small className="muted">
                    {author(root)} · {formatDate(root.created_at)}
                  </small>
                  {replies.map((r) => (
                    <div key={r.id} className="doc-reply">
                      <p className="doc-body">{r.body}</p>
                      <small className="muted">
                        {author(r)} · {formatDate(r.created_at)}
                        {(isStaff || r.author_id === me.id) && (
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => void remove(r)}
                            aria-label="Eliminar respuesta"
                          >
                            Eliminar
                          </button>
                        )}
                      </small>
                    </div>
                  ))}
                  {replyTo === root.id ? (
                    <form className="doc-reply-form" onSubmit={(e) => void submit(e, root.id)}>
                      <label className="sr-only" htmlFor={`reply-${root.id}`}>
                        Respuesta
                      </label>
                      <textarea id={`reply-${root.id}`} name="body" rows={2} required maxLength={2000} />
                      <div className="form-actions">
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setReplyTo(null)}>
                          Cancelar
                        </button>
                        <button type="submit" className="btn btn-primary btn-xs" disabled={busy}>
                          Responder
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="doc-comment-actions">
                      <button type="button" className="btn btn-ghost btn-xs" onClick={() => setReplyTo(root.id)}>
                        Responder
                      </button>
                      {isStaff && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => void toggleResolved(root)}
                        >
                          {root.resolved ? <RotateCcw size={14} /> : <Check size={14} />}{' '}
                          {root.resolved ? 'Reabrir' : 'Resolver'}
                        </button>
                      )}
                      {isStaff && root.author_id !== project.client_id && clientPhone && (
                        <a
                          className="btn btn-wa btn-xs"
                          href={whatsappUrl(
                            clientPhone,
                            `Hola ${(project.client?.full_name || '').split(' ')[0]}, te dejamos ${root.kind === 'consulta' ? 'una consulta' : 'un comentario'} sobre "${doc.title}" (${project.title}): "${root.body}". Puedes responder aquí: ${portalUrl}`,
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <MessageCircle size={14} /> WhatsApp
                        </a>
                      )}
                      {(isStaff || root.author_id === me.id) && (
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Eliminar comentario ${n}`}
                          onClick={() => void remove(root)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>
    </div>
  );
}
