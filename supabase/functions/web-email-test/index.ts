// Edge Function "web-email-test" (solo admin):
//   POST {}                      → estado del envío: si hay clave de Resend, remitente y URL del sitio.
//   POST { action: 'send', to }  → envía un correo de prueba y devuelve el resultado de Resend.
// Nunca devuelve el valor de la clave.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
const DEFAULT_FROM = 'ALMN Projects <onboarding@resend.dev>';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Método no permitido.' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: role } = await caller.rpc('web_current_role');
  if (role !== 'admin') return reply({ error: 'Solo un administrador puede usar esta función.' }, 403);

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: settings } = await admin.from('web_settings').select('key,value');
  const setting = (k: string) => settings?.find((s) => s.key === k)?.value;
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const fromEnv = Deno.env.get('NOTIFY_FROM');
  const status = {
    resend_configured: Boolean(apiKey),
    from: fromEnv ?? setting('notify_from') ?? DEFAULT_FROM,
    from_source: fromEnv ? 'secreto NOTIFY_FROM' : setting('notify_from') ? 'configuración' : 'predeterminado de prueba',
    site_url: (Deno.env.get('SITE_URL') ?? setting('site_url') ?? '').replace(/\/+$/, ''),
  };

  const body = await req.json().catch(() => ({}));
  if (body.action !== 'send') return reply(status);

  const to = typeof body.to === 'string' ? body.to.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return reply({ ...status, error: 'Email de destino inválido.' }, 400);
  if (!apiKey) return reply({ ...status, error: 'Falta el secreto RESEND_API_KEY en Supabase.' }, 400);

  const when = new Date().toLocaleString('es', { timeZone: 'America/Argentina/Buenos_Aires' });
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: status.from,
      to: [to],
      subject: 'Correo de prueba · ALMN Projects',
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6"><h2>Correo de prueba</h2>
<p>Si lees esto, el envío de notificaciones de ALMN Projects funciona.</p>
<p style="color:#666">Remitente: ${status.from.replace(/</g, '&lt;')}<br>Enviado: ${when}</p></div>`,
      text: `Correo de prueba de ALMN Projects. Si lees esto, el envío funciona.\nRemitente: ${status.from}\nEnviado: ${when}`,
    }),
  });
  const detail = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (detail as { message?: string }).message ?? `Error ${res.status}`;
    return reply({ ...status, error: `Resend rechazó el envío (${res.status}): ${msg}` }, 502);
  }
  return reply({ ...status, sent: true, id: (detail as { id?: string }).id ?? null });
});
