'use client';
import '../panel.css';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { ArrowLeft, BadgeCheck, CheckCircle2, Download, FileSignature, ShieldCheck, XCircle } from 'lucide-react';
import { useSession } from '@/components/portal/use-session';
import { Loading, PanelMessage } from '@/components/portal/panel-shell';
import { CompanyBrand, companyFooter, useCompanyInfo } from '@/components/portal/company';
import { QuoteStatusBadge, SignaturePad, quoteScheduleView } from '@/components/portal/quotes';
import { Timeline } from '@/components/portal/schedule';
import { formatDay, type Profile } from '@/lib/db';
import { formatMoney } from '@/lib/billing';
import {
  getQuote,
  isExpired,
  quoteNumber,
  quoteTotals,
  rejectQuote,
  signQuote,
  verifyQuote,
  type Quote,
} from '@/lib/quotes';

/** Presupuesto para revisar, firmar (cliente) y descargar en PDF. /presupuesto?id=<id> */
export default function QuotePage() {
  const state = useSession();

  useEffect(() => {
    if (state.status === 'signed-out') {
      const next = window.location.pathname + window.location.search;
      window.location.replace(`/acceso?next=${encodeURIComponent(next)}`);
    }
  }, [state]);

  if (state.status === 'no-access') {
    return (
      <PanelMessage title="Sin acceso">
        <p>
          Tu cuenta no tiene acceso al portal. <a href="/acceso">Volver</a>
        </p>
      </PanelMessage>
    );
  }
  if (state.status !== 'ready') return <Loading />;
  return <QuoteDocument me={state.profile} />;
}

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('es', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

function QuoteDocument({ me }: { me: Profile }) {
  const id = new URLSearchParams(window.location.search).get('id') ?? '';
  const isClient = me.role === 'cliente';
  const company = useCompanyInfo();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState('');
  const [verified, setVerified] = useState<boolean | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const q = id ? await getQuote(id) : null;
      if (!q) throw new Error('No encontramos ese presupuesto o no tienes acceso.');
      setQuote(q);
      document.title = `${quoteNumber(q.number)} · ${q.title} | ALMN PROJECTS`;
      if (q.content_hash) setVerified(await verifyQuote(q.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cargar el presupuesto.');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const back = isClient ? '/portal?vista=presupuestos' : '/admin';

  if (error) {
    return (
      <PanelMessage title="Presupuesto no disponible">
        <p>{error}</p>
        <a className="btn btn-ghost btn-sm" href={back}>
          <ArrowLeft size={15} /> Volver
        </a>
      </PanelMessage>
    );
  }
  if (!quote) return <Loading />;

  const t = quoteTotals(quote);
  const expired = isExpired(quote);
  const client = quote.project?.client;
  const clientName = client?.company || client?.full_name || client?.email || '';
  const issued = quote.sent_at ?? quote.created_at;
  const canSign = isClient && quote.status === 'enviado' && !expired;
  const schedule = quoteScheduleView(quote.stages);
  const dated = quote.stages.filter((s) => s.start_date);
  const firstDay = dated.length ? dated.map((s) => s.start_date!).sort()[0] : null;
  const lastDay = dated.length
    ? dated
        .map((s) => s.end_date ?? s.start_date!)
        .sort()
        .at(-1)!
    : null;

  return (
    <div className="present quote-doc-page">
      <div className="present-bar no-print">
        <a className="btn btn-ghost btn-sm" href={back}>
          <ArrowLeft size={15} /> Volver
        </a>
        <span className="present-bar-hint muted small">
          Para el PDF, elige «Guardar como PDF» como destino en la ventana que se abre.
        </span>
        {canSign && (
          <a className="btn btn-ghost btn-sm" href="#firmar">
            <FileSignature size={15} /> Ir a firmar
          </a>
        )}
        <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>
          <Download size={15} /> Descargar PDF
        </button>
      </div>

      <article className="present-doc quote-doc">
        {notice && (
          <p className="form-msg form-msg-ok quote-notice no-print" role="status">
            <CheckCircle2 size={16} aria-hidden /> {notice}
          </p>
        )}
        <CompanyBrand info={company} />

        <header className="present-head quote-head">
          <div>
            <p className="present-kicker">Presupuesto {quoteNumber(quote.number)}</p>
            <h1>{quote.title}</h1>
            <p className="present-meta">
              <span>Emitido el {formatDay(issued.slice(0, 10))}</span>
              {quote.valid_until && <span>Válido hasta el {formatDay(quote.valid_until)}</span>}
            </p>
          </div>
          <QuoteStatusBadge status={quote.status} expired={expired} />
        </header>

        <section className="quote-parties">
          <div>
            <span>Cliente</span>
            <strong>{clientName || '—'}</strong>
            {client?.company && client.full_name && <small>{client.full_name}</small>}
            {client?.email && <small>{client.email}</small>}
          </div>
          <div>
            <span>Proyecto</span>
            <strong>{quote.project?.title ?? '—'}</strong>
            {quote.project?.service && <small>{quote.project.service}</small>}
          </div>
          <div>
            <span>Total</span>
            <strong className="quote-big-total">{formatMoney(t.total, quote.currency)}</strong>
            {firstDay && lastDay && (
              <small>
                Plazo: {formatDay(firstDay)} → {formatDay(lastDay)}
              </small>
            )}
          </div>
        </section>

        {quote.intro && <p className="quote-intro">{quote.intro}</p>}

        <section className="present-section">
          <h2>Detalle</h2>
          <div className="present-table-wrap">
            <table className="present-table quote-table">
              <thead>
                <tr>
                  <th>Concepto</th>
                  <th className="num">Cantidad</th>
                  <th className="num">Precio unitario</th>
                  <th className="num">Importe</th>
                </tr>
              </thead>
              <tbody>
                {quote.items.map((i) => (
                  <tr key={i.id}>
                    <td>
                      {i.description}
                      {i.detail && <small className="muted">{i.detail}</small>}
                    </td>
                    <td className="num">
                      {Number(i.quantity).toLocaleString('es')} {i.unit}
                    </td>
                    <td className="num">{formatMoney(Number(i.unit_price), quote.currency)}</td>
                    <td className="num">{formatMoney(Number(i.quantity) * Number(i.unit_price), quote.currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>Subtotal</td>
                  <td className="num">{formatMoney(t.subtotal, quote.currency)}</td>
                </tr>
                {t.discount > 0 && (
                  <tr>
                    <td colSpan={3}>Descuento</td>
                    <td className="num">− {formatMoney(t.discount, quote.currency)}</td>
                  </tr>
                )}
                {t.tax > 0 && (
                  <tr>
                    <td colSpan={3}>
                      {quote.tax_label} {Number(quote.tax_rate)} %
                    </td>
                    <td className="num">{formatMoney(t.tax, quote.currency)}</td>
                  </tr>
                )}
                <tr className="quote-total-row">
                  <td colSpan={3}>Total</td>
                  <td className="num">{formatMoney(t.total, quote.currency)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        {quote.stages.length > 0 && (
          <section className="present-section present-gantt quote-schedule">
            <h2>Cronograma propuesto</h2>
            <p className="muted small">
              {quote.status === 'aprobado'
                ? quote.schedule_applied_at
                  ? 'Este cronograma ya se cargó en el proyecto: puedes seguir su avance en tu portal.'
                  : 'Cronograma aprobado.'
                : 'Al aprobar el presupuesto, este cronograma se carga en tu proyecto. Si se aprueba después del inicio previsto, las fechas se corren para empezar ese día.'}
            </p>
            <Timeline items={schedule.items} phases={schedule.phases} />
          </section>
        )}

        {quote.terms && (
          <section className="present-section">
            <h2>Condiciones</h2>
            <p className="quote-terms-text">{quote.terms}</p>
          </section>
        )}

        <SignatureBlock quote={quote} verified={verified} />

        {canSign && (
          <SignForm
            quote={quote}
            me={me}
            onDone={async (text) => {
              setNotice(text);
              await load();
            }}
          />
        )}
        {isClient && quote.status === 'enviado' && expired && (
          <p className="form-msg form-msg-error no-print" role="alert">
            Este presupuesto venció el {formatDay(quote.valid_until!)}. Escríbele al equipo para recibir una versión
            actualizada.
          </p>
        )}
        {!isClient && quote.status === 'enviado' && (
          <p className="muted small no-print">El cliente lo verá con los botones para firmar o rechazar.</p>
        )}

        <footer className="present-foot">
          {companyFooter(company)} · Presupuesto {quoteNumber(quote.number)}
        </footer>
      </article>
    </div>
  );
}

function SignatureBlock({ quote, verified }: { quote: Quote; verified: boolean | null }) {
  if (quote.status === 'rechazado') {
    return (
      <section className="quote-signed is-rejected">
        <h2>
          <XCircle size={18} aria-hidden /> Presupuesto rechazado
        </h2>
        <p>
          El cliente lo rechazó el {dateTime(quote.responded_at ?? quote.updated_at)}.
          {quote.reject_reason && <> Motivo: “{quote.reject_reason}”</>}
        </p>
      </section>
    );
  }
  if (quote.status === 'anulado') {
    return (
      <section className="quote-signed is-rejected">
        <h2>
          <XCircle size={18} aria-hidden /> Presupuesto anulado
        </h2>
        <p>Este presupuesto ya no está vigente.</p>
      </section>
    );
  }
  if (quote.status !== 'aprobado' || !quote.signature) return null;
  return (
    <section className="quote-signed">
      <h2>
        <BadgeCheck size={18} aria-hidden /> Aprobado y firmado digitalmente
      </h2>
      <div className="quote-signed-grid">
        <figure className="quote-signature">
          <img src={quote.signature} alt={`Firma de ${quote.signer_name}`} />
          <figcaption>
            {quote.signer_name}
            {quote.signer_doc && <small>{quote.signer_doc}</small>}
          </figcaption>
        </figure>
        <dl>
          <dt>Fecha y hora</dt>
          <dd>{dateTime(quote.signed_at!)}</dd>
          {quote.signed_ip && (
            <>
              <dt>Dirección IP</dt>
              <dd>{quote.signed_ip}</dd>
            </>
          )}
          <dt>Código de verificación</dt>
          <dd>
            <code className="quote-hash">{quote.content_hash}</code>
          </dd>
          <dt>Integridad</dt>
          <dd>
            {verified === true ? (
              <span className="quote-ok">
                <ShieldCheck size={14} aria-hidden /> El contenido coincide con lo firmado
              </span>
            ) : verified === false ? (
              <span className="quote-bad">El contenido no coincide con lo firmado</span>
            ) : (
              '…'
            )}
          </dd>
        </dl>
      </div>
    </section>
  );
}

function SignForm({ quote, me, onDone }: { quote: Quote; me: Profile; onDone: (message: string) => Promise<void> }) {
  const [signature, setSignature] = useState<string | null>(null);
  const [name, setName] = useState(me.full_name ?? '');
  const [doc, setDoc] = useState('');
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const total = formatMoney(quoteTotals(quote).total, quote.currency);

  async function sign(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (name.trim().length < 3) return setError('Escribe tu nombre completo.');
    if (!signature) return setError('Dibuja tu firma en el recuadro.');
    if (!accept) return setError('Marca la casilla de aceptación para continuar.');
    setBusy(true);
    try {
      const r = await signQuote(quote.id, name.trim(), doc.trim(), signature);
      await onDone(
        r.stages > 0
          ? `¡Listo! Aprobaste el presupuesto y cargamos ${r.stages} etapa${r.stages === 1 ? '' : 's'} en el cronograma de tu proyecto.`
          : '¡Listo! Aprobaste el presupuesto. Le avisamos al equipo.',
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos registrar la firma.');
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    setBusy(true);
    setError('');
    try {
      await rejectQuote(quote.id, reason.trim());
      await onDone('Registramos tu respuesta y le avisamos al equipo.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos registrar tu respuesta.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="quote-sign no-print" id="firmar" aria-labelledby="firmar-h">
      <h2 id="firmar-h">
        <FileSignature size={18} aria-hidden /> Aprobar y firmar
      </h2>
      {rejecting ? (
        <div className="quote-reject">
          <label className="field">
            <span>¿Por qué lo rechazas? (opcional, ayuda al equipo a preparar otra propuesta)</span>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={2000} />
          </label>
          <div className="form-actions">
            {error && (
              <span className="form-msg form-msg-error" role="alert">
                {error}
              </span>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRejecting(false)} disabled={busy}>
              Volver
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => void reject()} disabled={busy}>
              {busy ? 'Enviando…' : 'Rechazar presupuesto'}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={sign} className="quote-sign-form">
          <div className="quote-sign-fields">
            <label className="field">
              <span>Nombre y apellido</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={120}
                autoComplete="name"
              />
            </label>
            <label className="field">
              <span>Documento o CUIT (opcional)</span>
              <input value={doc} onChange={(e) => setDoc(e.target.value)} maxLength={40} />
            </label>
          </div>
          <span className="field-label">Firma</span>
          <SignaturePad onChange={setSignature} />
          <label className="check quote-accept">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>
              Leí y acepto el presupuesto {quoteNumber(quote.number)} por un total de <strong>{total}</strong>
              {quote.stages.length > 0 && ', con su cronograma propuesto,'} y sus condiciones, y lo firmo de forma
              electrónica.
            </span>
          </label>
          <div className="form-actions">
            {error && (
              <span className="form-msg form-msg-error" role="alert">
                {error}
              </span>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRejecting(true)} disabled={busy}>
              Rechazar
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              <FileSignature size={15} /> {busy ? 'Firmando…' : 'Firmar y aprobar'}
            </button>
          </div>
          <p className="muted small">
            Registramos tu nombre, la fecha y hora, la dirección IP y un código de verificación del contenido firmado.
            Después de firmar, el presupuesto queda bloqueado y lo puedes descargar en PDF.
          </p>
        </form>
      )}
    </section>
  );
}
