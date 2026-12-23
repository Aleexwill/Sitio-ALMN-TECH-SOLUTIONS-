// Edge Function "web-create-client": un admin crea la cuenta de un cliente.
// - Verifica que quien llama sea admin (con su propio JWT y RLS).
// - Crea el usuario con contraseña temporal; el portal le exige cambiarla en el primer ingreso.
// - Si el email ya existe en Supabase Auth (p. ej. de otra app), solo le da acceso al portal.
// - Envía un email de bienvenida con Resend (si RESEND_API_KEY está configurado). La contraseña
//   temporal no se guarda en ninguna tabla: solo se devuelve al admin y va en ese email.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return 'Almn-' + Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Método no permitido.' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: role } = await caller.rpc('web_current_role');
  if (role !== 'admin') return reply({ error: 'Solo un administrador puede crear clientes.' }, 403);

  const body = await req.json().catch(() => ({}));
  const email = clean(body.email, 254).toLowerCase();
  const full_name = clean(body.full_name, 120);
  const company = clean(body.company, 120);
  const phone = clean(body.phone, 40);
  const whatsapp_phone = clean(body.whatsapp_phone, 15);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: 'Email inválido.' }, 400);
  if (full_name.length < 2) return reply({ error: 'Indica el nombre del cliente.' }, 400);
  if (whatsapp_phone && !/^[0-9]{8,15}$/.test(whatsapp_phone)) return reply({ error: 'WhatsApp inválido.' }, 400);

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // ¿Ya tiene perfil en el portal?
  const { data: existingProfile } = await admin.from('web_profiles').select('id').ilike('email', email).maybeSingle();
  if (existingProfile) return reply({ error: 'Ese email ya tiene acceso al portal.' }, 409);

  const password = tempPassword();
  const meta = { app: 'almn-web', full_name, company, must_change_password: true };
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: meta });

  let userId: string;
  let existing = false;
  if (created.error) {
    // El email ya existe en Supabase Auth (otra app del proyecto): se le da acceso con el mismo usuario.
    const { data: found } = await admin.rpc('web_find_auth_user', { p_email: email });
    if (!found) return reply({ error: created.error.message }, 400);
    userId = found as string;
    existing = true;
    const { error } = await admin.from('web_profiles').insert({ id: userId, email, full_name, company });
    if (error) return reply({ error: error.message }, 400);
  } else {
    userId = created.data.user.id;
  }

  await admin.from('web_profiles').update({ full_name, company, phone, whatsapp_phone }).eq('id', userId);

  // Email de bienvenida (directo, sin pasar por la cola para no guardar la contraseña).
  let emailed = false;
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const { data: settings } = await admin.from('web_settings').select('key,value');
  const setting = (k: string) => settings?.find((s) => s.key === k)?.value;
  const site = (Deno.env.get('SITE_URL') ?? setting('site_url') ?? '').replace(/\/+$/, '');
  if (apiKey && site) {
    const from = Deno.env.get('NOTIFY_FROM') ?? setting('notify_from') ?? 'ALMN Projects <onboarding@resend.dev>';
    const login = `${site}/acceso`;
    const lines = existing
      ? [`Hola ${full_name}, te dimos acceso al portal de clientes de ALMN Projects.`, `Ingresa con tu email (${email}) y tu contraseña habitual.`]
      : [
          `Hola ${full_name}, creamos tu cuenta en el portal de clientes de ALMN Projects. Desde ahí puedes seguir tus proyectos, ver novedades y los enlaces que compartimos contigo.`,
          `Email: ${email}`,
          `Contraseña temporal: ${password}`,
          'Al ingresar por primera vez te pediremos elegir una contraseña nueva.',
        ];
    const subject = 'Tu acceso al portal de ALMN Projects';
    const html = `<!doctype html><html lang="es"><body style="margin:0;background:#04070c;font-family:Arial,Helvetica,sans-serif;color:#e9eef5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#0a111b;border:1px solid #24364a;border-radius:10px">
<tr><td style="padding:28px 28px 8px"><img src="${esc(site)}/almn-projects-logo.png" alt="ALMN Projects" height="34" style="display:block;height:34px"></td></tr>
<tr><td style="padding:8px 28px 0"><h1 style="font-size:20px;margin:0 0 16px;color:#ffffff">${esc(subject)}</h1>
${lines.map((l) => `<p style="font-size:15px;line-height:1.6;margin:0 0 12px;color:#c5cfdb">${esc(l)}</p>`).join('')}
</td></tr>
<tr><td style="padding:12px 28px 28px"><a href="${esc(login)}" style="display:inline-block;background:#1a8cff;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:4px;font-size:15px">Ingresar al portal</a></td></tr>
</table></td></tr></table></body></html>`;
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [email], subject, html, text: `${lines.join('\n')}\n\nIngresar: ${login}` }),
    });
    emailed = res.ok;
  }

  return reply({ id: userId, email, existing, password: existing ? null : password, emailed });
});
