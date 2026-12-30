// Edge Function "web-notify": envía por email (Resend) las notificaciones encoladas en web_notifications.
// La despierta la base (pg_net) cada vez que encola algo. Solo procesa lo que ya está en la cola,
// por eso no necesita autenticación: llamarla de más no genera emails nuevos.
//
// Secretos (Supabase → Edge Functions → Secrets):
//   RESEND_API_KEY  (obligatorio)
//   NOTIFY_FROM     (opcional, ej. "ALMN Projects <notificaciones@tudominio.com>")
//   SITE_URL        (opcional; si falta se usa web_settings.site_url)
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

interface Job {
  id: string;
  event: string;
  payload: Record<string, string>;
  attempts: number;
  manual_retries?: number;
  email: string;
  full_name: string;
  role: 'admin' | 'funcionario' | 'cliente';
}

const STATUS: Record<string, string> = {
  solicitado: 'Solicitado',
  en_analisis: 'En análisis',
  en_desarrollo: 'En desarrollo',
  en_revision: 'En revisión',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
};

const esc = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function money(amount: unknown, currency: unknown) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount ?? ''} ${currency ?? ''}`.trim();
  try {
    const c = String(currency || 'USD');
    // Guaraníes como se escriben en Paraguay: "Gs. 1.250.000".
    return new Intl.NumberFormat(c === 'PYG' ? 'es-PY' : 'es', { style: 'currency', currency: c }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency ?? ''}`.trim();
  }
}

function render(job: Job, site: string) {
  const p = job.payload;
  const name = job.full_name || 'hola';
  const portal = `${site}/portal?proyecto=${encodeURIComponent(p.project_id ?? '')}`;
  const admin = `${site}/admin`;
  switch (job.event) {
    case 'lead_nuevo':
      return {
        subject: `Nueva solicitud de ${p.name}`,
        lines: [
          `${p.name}${p.company ? ` (${p.company})` : ''} escribió desde el sitio:`,
          `“${p.message}”`,
          `Email: ${p.email}${p.whatsapp ? ` · WhatsApp: +${p.whatsapp}` : ''}`,
        ],
        cta: ['Ver solicitudes', admin],
      };
    case 'cliente_nuevo':
      return {
        subject: `Nuevo cliente registrado: ${p.name || p.email}`,
        lines: [`${p.name || p.email}${p.company ? ` de ${p.company}` : ''} creó una cuenta en el portal.`],
        cta: ['Ver usuarios', admin],
      };
    case 'solicitud_proyecto':
      return {
        subject: `Nuevo proyecto solicitado: ${p.title}`,
        lines: [`Un cliente solicitó el proyecto “${p.title}”.`],
        cta: ['Revisar proyecto', admin],
      };
    case 'proyecto_creado':
      return {
        subject: `Tu proyecto “${p.title}” ya está en el portal`,
        lines: [`${name}, creamos el proyecto “${p.title}”. Desde el portal puedes seguir cada avance.`],
        cta: ['Ver mi proyecto', portal],
      };
    case 'estado_proyecto':
      return {
        subject: `“${p.title}” ahora está ${STATUS[p.status]?.toLowerCase() ?? p.status}`,
        lines: [`${name}, tu proyecto “${p.title}” cambió de estado a: ${STATUS[p.status] ?? p.status}.`],
        cta: ['Ver detalles', portal],
      };
    case 'proyecto_asignado':
      return {
        subject: `Te asignaron el proyecto “${p.title}”`,
        lines: [`Ahora eres responsable de “${p.title}”.`],
        cta: ['Abrir panel', admin],
      };
    case 'novedad':
      return {
        subject: `Novedad en “${p.title}”`,
        lines: [`${name}, el equipo publicó una novedad en tu proyecto:`, `“${p.body}”`],
        cta: ['Ver en el portal', portal],
      };
    case 'comentario_cliente':
      return {
        subject: `El cliente comentó en “${p.title}”`,
        lines: [`“${p.body}”`],
        cta: ['Responder', admin],
      };
    case 'enlace_compartido':
      return {
        subject: `Nuevo enlace en “${p.title}”: ${p.link_title}`,
        lines: [`${name}, compartimos “${p.link_title}” en tu proyecto “${p.title}”.`],
        cta: ['Ver enlaces del proyecto', portal],
      };
    case 'cronograma_compartido':
      return {
        subject: `Ya puedes ver el cronograma de “${p.title}”`,
        lines: [
          `${name}, compartimos contigo el cronograma de tu proyecto “${p.title}”, con sus etapas, fechas y avance.`,
        ],
        cta: ['Ver cronograma', `${site}/portal?vista=cronograma&proyecto=${encodeURIComponent(p.project_id ?? '')}`],
      };
    case 'modulo_completado':
      return {
        subject: `Completamos el módulo “${p.phase_title}” de “${p.title}”`,
        lines: [
          `${name}, terminamos el módulo “${p.phase_title}” de tu proyecto “${p.title}”.`,
          p.next_title
            ? `Ya comenzamos con el siguiente: “${p.next_title}”. Puedes seguir su avance en el cronograma.`
            : 'Puedes ver el detalle y el avance en el cronograma.',
        ],
        cta: ['Ver cronograma', `${site}/portal?vista=cronograma&proyecto=${encodeURIComponent(p.project_id ?? '')}`],
      };
    case 'presupuesto_enviado':
      return {
        subject: `Presupuesto N.º ${p.number} para “${p.title}”: listo para tu aprobación`,
        lines: [
          `${name}, te enviamos el presupuesto “${p.quote_title}” de tu proyecto “${p.title}” por ${money(p.total, p.currency)}.`,
          p.valid_until ? `Es válido hasta el ${p.valid_until}.` : '',
          'Puedes revisarlo, descargarlo en PDF y aprobarlo con tu firma digital desde el portal.',
        ].filter(Boolean),
        cta: ['Revisar y firmar', `${site}/presupuesto?id=${encodeURIComponent(p.quote_id ?? '')}`],
      };
    case 'presupuesto_firmado':
      return {
        subject: `${p.signer} firmó el presupuesto N.º ${p.number} (${p.title})`,
        lines: [
          `El presupuesto “${p.quote_title}” del proyecto “${p.title}” fue aprobado y firmado por ${p.signer}.`,
          `Total aprobado: ${money(p.total, p.currency)}.`,
        ],
        cta: ['Ver presupuesto', admin],
      };
    case 'presupuesto_rechazado':
      return {
        subject: `El cliente rechazó el presupuesto N.º ${p.number} (${p.title})`,
        lines: [
          `El presupuesto “${p.quote_title}” del proyecto “${p.title}” fue rechazado.`,
          p.reason ? `Motivo: “${p.reason}”` : 'No indicó un motivo.',
        ],
        cta: ['Ver presupuesto', admin],
      };
    case 'pruebas_pendientes': {
      const n = Number(p.count) || 0;
      return {
        subject: `Tienes ${n} caso${n === 1 ? '' : 's'} de prueba para revisar en “${p.title}”`,
        lines: [
          `${name}, te pedimos que pruebes ${n === 1 ? 'un caso' : `${n} casos`} de tu proyecto “${p.title}”.`,
          'En cada uno vas a ver los pasos a seguir y el resultado esperado. Cuéntanos si funcionó o, si algo falla, descríbelo y adjunta una captura: lo corregimos y te lo devolvemos para que lo pruebes otra vez.',
        ],
        cta: ['Ir a mis pruebas', `${site}/portal?vista=pruebas&proyecto=${encodeURIComponent(p.project_id ?? '')}`],
      };
    }
    case 'prueba_fallida':
      return {
        subject: `${p.result === 'bloqueado' ? 'Caso bloqueado' : 'Falla reportada'}: ${p.number} “${p.case_title}” (${p.title})`,
        lines: [
          `El cliente ${p.result === 'bloqueado' ? 'no pudo ejecutar' : 'reportó una falla en'} el caso ${p.number} “${p.case_title}” del proyecto “${p.title}” (intento ${p.round}).`,
          `“${p.comment}”`,
          'Cuando esté corregido, márcalo como «Corregido» para devolvérselo y que lo pruebe otra vez.',
        ],
        cta: ['Ver el caso', admin],
      };
    case 'documento_compartido':
      return {
        subject: `Nuevo documento en “${p.title}”: ${p.doc_title}`,
        lines: [`${name}, compartimos “${p.doc_title}” en tu proyecto “${p.title}”. Puedes verlo en tu portal.`],
        cta: ['Ver documento', portal],
      };
    case 'comentario_documento':
      return {
        subject: `El cliente ${p.kind === 'cambio' ? 'pidió un cambio' : p.kind === 'consulta' ? 'hizo una consulta' : 'comentó'} en “${p.doc_title}”`,
        lines: [`Proyecto: ${p.title}`, ...(p.anchor ? [`Parte del flujo: ${p.anchor}`] : []), `“${p.body}”`],
        cta: ['Ver y responder', admin],
      };
    case 'consulta_documento':
      return {
        subject:
          p.kind === 'consulta'
            ? `Tenemos una consulta sobre “${p.doc_title}”`
            : `Nuevo comentario en “${p.doc_title}”`,
        lines: [
          `${name}, el equipo escribió sobre “${p.doc_title}” en tu proyecto “${p.title}”:`,
          ...(p.anchor ? [`Parte del flujo: ${p.anchor}`] : []),
          `“${p.body}”`,
        ],
        cta: ['Responder en el portal', portal],
      };
    default:
      return null;
  }
}

function html(subject: string, lines: string[], cta: string[], site: string, contact = '') {
  return `<!doctype html><html lang="es"><body style="margin:0;background:#04070c;font-family:Arial,Helvetica,sans-serif;color:#e9eef5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#0a111b;border:1px solid #24364a;border-radius:10px">
<tr><td style="padding:28px 28px 8px"><img src="${esc(site)}/almn-projects-logo.png" alt="ALMN Projects" height="34" style="display:block;height:34px"></td></tr>
<tr><td style="padding:8px 28px 0"><h1 style="font-size:20px;line-height:1.3;margin:0 0 16px;color:#ffffff">${esc(subject)}</h1>
${lines.map((l) => `<p style="font-size:15px;line-height:1.6;margin:0 0 12px;color:#c5cfdb;white-space:pre-wrap">${esc(l)}</p>`).join('')}
</td></tr>
<tr><td style="padding:12px 28px 28px"><a href="${esc(cta[1])}" style="display:inline-block;background:#1a8cff;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:4px;font-size:15px">${esc(cta[0])}</a></td></tr>
</table>
<p style="font-size:12px;color:#5f6f83;margin:16px 0 0">ALMN Projects · Soluciones tecnológicas${contact ? ` · ${esc(contact)}` : ''}. Puedes desactivar estos emails desde tu portal.</p>
</td></tr></table></body></html>`;
}

Deno.serve(async () => {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) return Response.json({ skipped: 'Falta el secreto RESEND_API_KEY; las notificaciones quedan en cola.' });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const { data: settings } = await db.from('web_settings').select('key,value');
  const setting = (k: string) => settings?.find((s) => s.key === k)?.value;
  const site = (Deno.env.get('SITE_URL') ?? setting('site_url') ?? '').replace(/\/+$/, '');
  const from = Deno.env.get('NOTIFY_FROM') ?? setting('notify_from') ?? 'ALMN Projects <onboarding@resend.dev>';
  const contact = ['company_email', 'company_phone', 'company_web'].map(setting).filter(Boolean).join(' · ');
  if (!site) return Response.json({ skipped: 'Falta site_url en web_settings; las notificaciones quedan en cola.' });

  const { data: jobs, error } = await db.rpc('web_claim_notifications', { p_limit: 20 });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  let sent = 0;
  for (const job of (jobs ?? []) as Job[]) {
    const msg = render(job, site);
    if (!msg) {
      await db
        .from('web_notifications')
        .update({ status: 'error', last_error: `Evento desconocido: ${job.event}` })
        .eq('id', job.id);
      continue;
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `${job.id}:${job.manual_retries ?? 0}`,
      },
      body: JSON.stringify({
        from,
        to: [job.email],
        subject: msg.subject,
        html: html(msg.subject, msg.lines, msg.cta, site, contact),
        text: `${msg.subject}\n\n${msg.lines.join('\n\n')}\n\n${msg.cta[0]}: ${msg.cta[1]}${contact ? `\n\nALMN Projects · ${contact}` : ''}`,
      }),
    });
    if (res.ok) {
      sent++;
      await db
        .from('web_notifications')
        .update({ status: 'enviado', sent_at: new Date().toISOString(), last_error: null })
        .eq('id', job.id);
    } else {
      const detail = (await res.text()).slice(0, 500);
      // Errores temporales (429/5xx) vuelven a la cola; el resto queda como error.
      const retry = (res.status === 429 || res.status >= 500) && job.attempts < 5;
      await db
        .from('web_notifications')
        .update({ status: retry ? 'pendiente' : 'error', last_error: `Resend ${res.status}: ${detail}` })
        .eq('id', job.id);
    }
  }
  return Response.json({ processed: jobs?.length ?? 0, sent });
});
