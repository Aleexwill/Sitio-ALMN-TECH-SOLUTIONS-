// Edge Function "web-create-client" (solo admin):
//   POST { email, full_name, company?, phone?, whatsapp_phone? }  → crea un cliente.
//   POST { action: 'reset', id, send_email? }                     → nuevo acceso para un usuario existente.
//   POST { action: 'email', id, email, send_access? }             → corrige el email (usuario de ingreso).
// Las cuentas quedan con contraseña temporal y el portal exige cambiarla en el primer ingreso.
// La contraseña temporal no se guarda en ninguna tabla: solo se devuelve al admin y, si se pide, va por email.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.121.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });

const esc = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return 'Almn-' + Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Envía el correo con el acceso. Devuelve null si salió bien o el motivo del fallo. */
async function sendAccessEmail(
  admin: SupabaseClient,
  p: { email: string; full_name: string; password: string | null; reset: boolean },
): Promise<string | null> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) return 'Falta el secreto RESEND_API_KEY.';
  const { data: settings } = await admin.from('web_settings').select('key,value');
  const setting = (k: string) => settings?.find((s) => s.key === k)?.value;
  const site = (Deno.env.get('SITE_URL') ?? setting('site_url') ?? '').replace(/\/+$/, '');
  if (!site) return 'Falta la URL del sitio en Configuración.';
  const from = Deno.env.get('NOTIFY_FROM') ?? setting('notify_from') ?? 'ALMN Projects <onboarding@resend.dev>';
  const login = `${site}/acceso`;
  const hello = `Hola ${p.full_name || ''}`.trim();
  const lines = !p.password
    ? [
        `${hello}, te dimos acceso al portal de clientes de ALMN Projects.`,
        `Ingresa con tu email (${p.email}) y tu contraseña habitual.`,
      ]
    : [
        p.reset
          ? `${hello}, te enviamos un nuevo acceso al portal de ALMN Projects. La contraseña anterior ya no funciona.`
          : `${hello}, creamos tu cuenta en el portal de clientes de ALMN Projects. Desde ahí puedes seguir tus proyectos, ver novedades y los enlaces que compartimos contigo.`,
        `Email: ${p.email}`,
        `Contraseña temporal: ${p.password}`,
        'Al ingresar te pediremos elegir una contraseña nueva.',
      ];
  const subject = p.reset ? 'Tu nuevo acceso al portal de ALMN Projects' : 'Tu acceso al portal de ALMN Projects';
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
    body: JSON.stringify({ from, to: [p.email], subject, html, text: `${lines.join('\n')}\n\nIngresar: ${login}` }),
  });
  if (res.ok) return null;
  const detail = (await res.json().catch(() => ({}))) as { message?: string };
  return `Resend ${res.status}: ${detail.message ?? 'error'}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Método no permitido.' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: role } = await caller.rpc('web_current_role');
  if (role !== 'admin') return reply({ error: 'Solo un administrador puede gestionar accesos.' }, 403);
  const { data: me } = await caller.auth.getUser();

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const body = await req.json().catch(() => ({}));

  // ---------- Nuevo acceso para un usuario existente ----------
  if (body.action === 'reset') {
    const id = clean(body.id, 64);
    if (id === me.user?.id)
      return reply({ error: 'Para tu propia cuenta usa "¿Olvidaste tu contraseña?" en /acceso.' }, 400);
    const { data: profile } = await admin.from('web_profiles').select('id,email,full_name').eq('id', id).maybeSingle();
    if (!profile) return reply({ error: 'Usuario no encontrado.' }, 404);
    const { data: current, error: getErr } = await admin.auth.admin.getUserById(id);
    if (getErr || !current.user) return reply({ error: 'No encontramos la cuenta de ingreso de ese usuario.' }, 404);
    const password = tempPassword();
    const { error } = await admin.auth.admin.updateUserById(id, {
      password,
      email_confirm: true,
      user_metadata: { ...current.user.user_metadata, must_change_password: true },
    });
    if (error) return reply({ error: error.message }, 400);
    const emailError = body.send_email
      ? await sendAccessEmail(admin, { email: profile.email, full_name: profile.full_name, password, reset: true })
      : null;
    return reply({
      id,
      email: profile.email,
      existing: false,
      password,
      emailed: Boolean(body.send_email) && !emailError,
      email_error: emailError,
    });
  }

  // ---------- Corregir el email (usuario de ingreso) ----------
  if (body.action === 'email') {
    const id = clean(body.id, 64);
    const email = clean(body.email, 254).toLowerCase();
    const self = id === me.user?.id;
    const sendAccess = Boolean(body.send_access) && !self;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: 'Email inválido.' }, 400);
    const { data: profile } = await admin.from('web_profiles').select('id,email,full_name').eq('id', id).maybeSingle();
    if (!profile) return reply({ error: 'Usuario no encontrado.' }, 404);
    if (profile.email.toLowerCase() === email) return reply({ error: 'Ese ya es el email actual.' }, 400);
    const { data: current, error: getErr } = await admin.auth.admin.getUserById(id);
    if (getErr || !current.user) return reply({ error: 'No encontramos la cuenta de ingreso de ese usuario.' }, 404);
    // Las cuentas compartidas con otra aplicación del proyecto no se tocan: cambiaría su ingreso allí también.
    if (current.user.user_metadata?.app !== 'almn-web') {
      return reply(
        { error: 'Esta cuenta también se usa en otra aplicación; su email no se puede cambiar desde aquí.' },
        409,
      );
    }
    const { data: takenProfile } = await admin.from('web_profiles').select('id').ilike('email', email).maybeSingle();
    const { data: takenAuth } = await admin.rpc('web_find_auth_user', { p_email: email });
    if ((takenProfile && takenProfile.id !== id) || (takenAuth && takenAuth !== id)) {
      return reply({ error: 'Ese email ya lo usa otra cuenta.' }, 409);
    }
    const password = sendAccess ? tempPassword() : null;
    const { error } = await admin.auth.admin.updateUserById(id, {
      email,
      email_confirm: true,
      ...(password ? { password, user_metadata: { ...current.user.user_metadata, must_change_password: true } } : {}),
    });
    if (error) return reply({ error: error.message }, 400);
    const { error: profErr } = await admin.from('web_profiles').update({ email }).eq('id', id);
    if (profErr) {
      // Deja la cuenta como estaba para no separar el ingreso del perfil.
      await admin.auth.admin.updateUserById(id, { email: profile.email, email_confirm: true });
      return reply({ error: profErr.message }, 400);
    }
    const emailError = password
      ? await sendAccessEmail(admin, { email, full_name: profile.full_name, password, reset: true })
      : null;
    return reply({
      id,
      email,
      previous_email: profile.email,
      existing: false,
      password,
      emailed: Boolean(password) && !emailError,
      email_error: emailError,
    });
  }

  // ---------- Alta de cliente ----------
  const email = clean(body.email, 254).toLowerCase();
  const full_name = clean(body.full_name, 120);
  const company = clean(body.company, 120);
  const phone = clean(body.phone, 40);
  const whatsapp_phone = clean(body.whatsapp_phone, 15);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: 'Email inválido.' }, 400);
  if (full_name.length < 2) return reply({ error: 'Indica el nombre del cliente.' }, 400);
  if (whatsapp_phone && !/^[0-9]{8,15}$/.test(whatsapp_phone)) return reply({ error: 'WhatsApp inválido.' }, 400);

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

  const emailError = await sendAccessEmail(admin, {
    email,
    full_name,
    password: existing ? null : password,
    reset: false,
  });
  return reply({
    id: userId,
    email,
    existing,
    password: existing ? null : password,
    emailed: !emailError,
    email_error: emailError,
  });
});
