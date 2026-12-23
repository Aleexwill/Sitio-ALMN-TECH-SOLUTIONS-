'use client';
import { useState, type SyntheticEvent } from 'react';
import { updateMyProfile, type Profile } from '@/lib/db';
import { text } from '@/lib/form';
import { normalizePhone } from '@/lib/whatsapp';

/** Datos propios. El cliente además elige sus avisos por WhatsApp. */
export function ProfileForm({ me, title = 'Mis datos' }: { me: Profile; title?: string }) {
  const isClient = me.role === 'cliente';
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function save(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => text(f, k);
    try {
      const rawWa = get('whatsapp_phone');
      const whatsapp = normalizePhone(rawWa);
      if (rawWa && !whatsapp)
        throw new Error('Revisa el WhatsApp: usa el formato internacional, por ejemplo +54 9 11 2233 4455.');
      const wantsWa = isClient && f.get('notify_whatsapp') === 'on';
      if (wantsWa && !whatsapp) throw new Error('Para recibir avisos por WhatsApp indica tu número.');
      await updateMyProfile(me.id, {
        full_name: get('full_name'),
        company: get('company'),
        phone: get('phone'),
        whatsapp_phone: whatsapp,
        notify_email: f.get('notify_email') === 'on',
        notify_whatsapp: wantsWa,
        // Registro del consentimiento: se guarda la primera vez que lo activa.
        whatsapp_opt_in_at: wantsWa ? (me.whatsapp_opt_in_at ?? new Date().toISOString()) : null,
      });
      setMsg({ kind: 'ok', text: 'Datos guardados.' });
      // El nombre también se muestra en el encabezado: recarga para reflejarlo.
      if (get('full_name') !== me.full_name) window.location.reload();
    } catch (err) {
      setMsg({ kind: 'error', text: err instanceof Error ? err.message : 'No pudimos guardar tus datos.' });
    }
  }

  return (
    <section className="profile-section">
      <h3 className="panel-h">{title}</h3>
      <form className="card form-grid" onSubmit={save}>
        <label className="field">
          <span>Nombre</span>
          <input name="full_name" defaultValue={me.full_name} maxLength={120} autoComplete="name" />
        </label>
        <label className="field">
          <span>Email</span>
          <input value={me.email} readOnly disabled />
        </label>
        <label className="field">
          <span>Empresa</span>
          <input name="company" defaultValue={me.company} maxLength={120} autoComplete="organization" />
        </label>
        <label className="field">
          <span>Teléfono</span>
          <input name="phone" defaultValue={me.phone} maxLength={40} autoComplete="tel" />
        </label>
        <label className="field">
          <span>WhatsApp</span>
          <input
            name="whatsapp_phone"
            type="tel"
            defaultValue={me.whatsapp_phone ? `+${me.whatsapp_phone}` : ''}
            maxLength={20}
            placeholder="+54 9 11 2233 4455"
          />
          <small>Con código de país.</small>
        </label>
        <div className="field prefs">
          <span>Avisos</span>
          <label className="check">
            <input type="checkbox" name="notify_email" defaultChecked={me.notify_email} /> Recibir avisos por email
          </label>
          {isClient && (
            <label className="check">
              <input type="checkbox" name="notify_whatsapp" defaultChecked={me.notify_whatsapp} /> Acepto recibir avisos
              de mis proyectos por WhatsApp
            </label>
          )}
        </div>
        <div className="span-2 form-actions">
          {msg && <span className={`form-msg form-msg-${msg.kind}`}>{msg.text}</span>}
          <button type="submit" className="btn btn-primary btn-sm">
            Guardar datos
          </button>
        </div>
      </form>
    </section>
  );
}
