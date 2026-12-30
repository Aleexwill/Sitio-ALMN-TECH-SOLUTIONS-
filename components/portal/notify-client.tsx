'use client';
import { useState } from 'react';
import { Mail, MessageCircle } from 'lucide-react';
import { notifyShared, type Project, type SharedKind } from '@/lib/db';
import { whatsappUrl } from '@/lib/whatsapp';

/** Avisar al cliente de algo compartido: email (cola de Resend) o WhatsApp (mensaje ya escrito). */
export function NotifyClient({
  project,
  kind,
  id,
  label,
}: {
  project: Project;
  kind: SharedKind;
  id: string;
  label?: string;
}) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const client = project.client;
  const phone = client?.notify_whatsapp ? client.whatsapp_phone : '';
  const first = (client?.full_name || '').split(' ')[0];
  const origin = window.location.origin;
  const url =
    kind === 'cronograma' || kind === 'pruebas'
      ? `${origin}/portal?vista=${kind}&proyecto=${encodeURIComponent(project.id)}`
      : kind === 'presupuesto'
        ? `${origin}/presupuesto?id=${encodeURIComponent(id)}`
        : `${origin}/portal?proyecto=${encodeURIComponent(project.id)}`;
  const what =
    kind === 'cronograma'
      ? `el cronograma de tu proyecto "${project.title}"`
      : kind === 'presupuesto'
        ? `el presupuesto${label ? ` "${label}"` : ''} de tu proyecto "${project.title}" para tu aprobación`
        : `${kind === 'documento' ? 'el documento' : 'el enlace'} "${label}" en tu proyecto "${project.title}"`;
  const message =
    kind === 'pruebas'
      ? `Hola${first ? ` ${first}` : ''}, te escribimos de ALMN Projects. Tienes casos de prueba para ejecutar en tu proyecto "${project.title}". Sigue los pasos y cuéntanos cómo te fue aquí: ${url}`
      : `Hola${first ? ` ${first}` : ''}, te escribimos de ALMN Projects. Compartimos contigo ${what}. Puedes verlo aquí: ${url}`;

  async function email() {
    setState('sending');
    setError('');
    try {
      await notifyShared(kind, id);
      setState('sent');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos enviar el aviso.');
      setState('idle');
    }
  }

  return (
    <span className="notify-client">
      <button
        type="button"
        className="btn btn-ghost btn-xs"
        onClick={() => void email()}
        disabled={state !== 'idle'}
        title="Enviar un aviso por email al cliente"
      >
        <Mail size={14} /> {state === 'sent' ? 'Email en cola' : state === 'sending' ? 'Enviando…' : 'Email'}
      </button>
      {phone ? (
        <a
          className="btn btn-wa btn-xs"
          href={whatsappUrl(phone, message)}
          target="_blank"
          rel="noopener noreferrer"
          title="Abrir WhatsApp con el aviso ya escrito"
        >
          <MessageCircle size={14} /> WhatsApp
        </a>
      ) : (
        <span className="muted small" title="El cliente no activó los avisos por WhatsApp en su portal">
          <MessageCircle size={14} /> Sin WhatsApp
        </span>
      )}
      {error && (
        <span className="form-msg form-msg-error notify-client-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
