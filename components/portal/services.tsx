'use client';
// Admin → Servicios: el catálogo que aparece en el sitio, en los formularios de proyecto
// y en el editor de presupuestos (con su precio de referencia).
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { CURRENCIES, CURRENCY_LABEL, formatMoney } from '@/lib/billing';
import { getDefaultCurrency } from '@/lib/db';
import { text } from '@/lib/form';
import {
  createService,
  deleteService,
  listServices,
  reorderServices,
  updateService,
  type Service,
  type ServiceFields,
} from '@/lib/services';

const errorText = (e: unknown, fallback: string) => {
  const m = e instanceof Error ? e.message : '';
  if (/web_services_title_key|duplicate key/i.test(m)) return 'Ya existe un servicio con ese nombre.';
  return m || fallback;
};

/** Precio de referencia como texto ("Gs. 220.000 / h"). */
export function servicePrice(s: Pick<Service, 'price' | 'price_unit' | 'currency'>) {
  if (s.price === null || s.price === undefined) return '';
  return `${formatMoney(Number(s.price), s.currency)}${s.price_unit ? ` / ${s.price_unit}` : ''}`;
}

export function AdminServices() {
  const [services, setServices] = useState<Service[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [currency, setCurrency] = useState('USD');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setServices(await listServices());
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e, 'No pudimos cargar los servicios.') });
    }
  }, []);

  useEffect(() => {
    void load();
    void getDefaultCurrency().then(setCurrency);
  }, [load]);

  async function run(fn: () => Promise<void>, ok?: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      await load();
      if (ok) setMsg({ kind: 'ok', text: ok });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e, 'No pudimos guardar el cambio.') });
    } finally {
      setBusy(false);
    }
  }

  function move(index: number, dir: -1 | 1) {
    if (!services) return;
    const ids = services.map((s) => s.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    void run(() => reorderServices(ids));
  }

  async function save(fields: ServiceFields, id: string) {
    await run(
      async () => {
        if (id === 'nuevo') await createService(fields, (services?.length ?? 0) + 1);
        else await updateService(id, fields);
        setEditing(null);
      },
      id === 'nuevo' ? 'Servicio agregado.' : 'Servicio guardado.',
    );
  }

  const active = services?.filter((s) => s.active).length ?? 0;

  return (
    <section className="services-admin">
      <div className="toolbar">
        <div>
          <h3 className="panel-h">Servicios</h3>
          <p className="muted small">
            Se muestran en la sección Soluciones del sitio y en los formularios de proyecto. El precio de referencia
            solo lo ves tú: sirve para agregarlos rápido a un presupuesto.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setEditing('nuevo')}
          disabled={editing === 'nuevo'}
        >
          <Plus size={16} /> Agregar servicio
        </button>
      </div>

      {msg && (
        <p className={`form-msg form-msg-${msg.kind}`} role="status">
          {msg.text}
        </p>
      )}

      {editing === 'nuevo' && (
        <ServiceForm
          currency={currency}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={(f) => save(f, 'nuevo')}
        />
      )}

      {services === null ? (
        <p className="muted">Cargando…</p>
      ) : services.length === 0 ? (
        <p className="empty">Todavía no hay servicios. Agrega el primero con «Agregar servicio».</p>
      ) : (
        <>
          <p className="muted small">
            {active} de {services.length} visible{services.length === 1 ? '' : 's'} en el sitio.
          </p>
          <ul className="service-list">
            {services.map((s, i) =>
              editing === s.id ? (
                <li key={s.id}>
                  <ServiceForm
                    service={s}
                    currency={currency}
                    busy={busy}
                    onCancel={() => setEditing(null)}
                    onSave={(f) => save(f, s.id)}
                  />
                </li>
              ) : (
                <li key={s.id} className={`service-row card ${s.active ? '' : 'is-hidden'}`}>
                  <div className="service-main">
                    <strong>
                      {s.title}
                      {!s.active && <span className="service-tag service-tag-off">Oculto</span>}
                    </strong>
                    {s.description && <span className="muted small">{s.description}</span>}
                    <span className="service-meta">
                      {s.tags.map((t) => (
                        <span key={t} className="service-tag">
                          {t}
                        </span>
                      ))}
                      {s.price !== null && <span className="service-price">{servicePrice(s)}</span>}
                    </span>
                  </div>
                  <div className="quote-tools">
                    <button
                      type="button"
                      className="icon-btn icon-btn-edit"
                      aria-label={`Subir ${s.title}`}
                      title="Subir"
                      disabled={busy || i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-edit"
                      aria-label={`Bajar ${s.title}`}
                      title="Bajar"
                      disabled={busy || i === services.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-edit"
                      aria-label={s.active ? `Ocultar ${s.title} del sitio` : `Mostrar ${s.title} en el sitio`}
                      title={s.active ? 'Ocultar del sitio' : 'Mostrar en el sitio'}
                      disabled={busy}
                      onClick={() => void run(() => updateService(s.id, { active: !s.active }))}
                    >
                      {s.active ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-edit"
                      aria-label={`Editar ${s.title}`}
                      title="Editar"
                      disabled={busy}
                      onClick={() => setEditing(s.id)}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Borrar ${s.title}`}
                      title="Borrar"
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            `¿Borrar «${s.title}»? Los proyectos que ya lo usan conservan el nombre. Si solo quieres sacarlo del sitio, ocúltalo.`,
                          )
                        )
                          void run(() => deleteService(s.id), 'Servicio borrado.');
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </li>
              ),
            )}
          </ul>
        </>
      )}
    </section>
  );
}

function ServiceForm({
  service,
  currency,
  busy,
  onSave,
  onCancel,
}: {
  service?: Service;
  currency: string;
  busy: boolean;
  onSave: (f: ServiceFields) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState('');

  function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => text(f, k);
    const title = get('title');
    if (title.length < 2) return setError('Escribe el nombre del servicio (al menos 2 letras).');
    const tags = [
      ...new Set(
        get('tags')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ];
    if (tags.length > 8) return setError('Usa hasta 8 etiquetas.');
    // Acepta "220.000", "220000", "30,5" o "30.5".
    const raw = get('price').replace(/\s/g, '');
    const rawPrice = raw.includes(',')
      ? raw.replace(/\./g, '').replace(',', '.')
      : /^\d{1,3}(\.\d{3})+$/.test(raw)
        ? raw.replace(/\./g, '')
        : raw;
    const price = rawPrice === '' ? null : Number(rawPrice);
    if (price !== null && (!Number.isFinite(price) || price < 0)) return setError('Revisa el precio: solo números.');
    setError('');
    onSave({
      title,
      description: get('description'),
      tags,
      price,
      price_unit: get('price_unit'),
      currency: get('currency') || currency,
      active: f.get('active') === 'on',
    });
  }

  return (
    <form className="card form-grid service-form" onSubmit={submit}>
      <label className="field">
        <span>Nombre</span>
        <input name="title" required minLength={2} maxLength={80} defaultValue={service?.title} />
      </label>
      <label className="field">
        <span>Etiquetas (separadas por coma)</span>
        <input name="tags" maxLength={200} defaultValue={service?.tags.join(', ')} placeholder="Web, Móvil, APIs" />
      </label>
      <label className="field span-2">
        <span>Descripción</span>
        <textarea name="description" rows={2} maxLength={400} defaultValue={service?.description} />
      </label>
      <div className="service-price-row span-2">
        <label className="field">
          <span>Precio de referencia (opcional)</span>
          <input
            name="price"
            inputMode="decimal"
            defaultValue={service?.price ?? ''}
            placeholder={currency === 'PYG' ? '220000' : '30'}
          />
        </label>
        <label className="field">
          <span>Por</span>
          <input
            name="price_unit"
            maxLength={20}
            list="service-units"
            defaultValue={service?.price_unit ?? 'h'}
            placeholder="h, mes, proyecto…"
          />
          <datalist id="service-units">
            {['h', 'mes', 'proyecto', 'licencia', 'usuario'].map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </datalist>
        </label>
        <label className="field">
          <span>Moneda</span>
          <select name="currency" defaultValue={service?.currency ?? currency}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {CURRENCY_LABEL[c] ?? c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="check span-2">
        <input type="checkbox" name="active" defaultChecked={service?.active ?? true} /> Mostrar en el sitio y en los
        formularios
      </label>
      <div className="span-2 form-actions">
        {error && (
          <span className="form-msg form-msg-error" role="alert">
            {error}
          </span>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? 'Guardando…' : service ? 'Guardar servicio' : 'Agregar servicio'}
        </button>
      </div>
    </form>
  );
}
