'use client';
import { useState, type SyntheticEvent } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { sendContactRequest } from '@/lib/db';
import { text } from '@/lib/form';
import { normalizePhone } from '@/lib/whatsapp';

type State = 'idle' | 'sending' | 'sent' | 'error';

export function ContactForm() {
  const [state, setState] = useState<State>('idle');

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const field = (key: string) => text(data, key);
    setState('sending');
    try {
      await sendContactRequest({
        name: field('nombre'),
        company: field('empresa'),
        email: field('email'),
        message: field('mensaje'),
        whatsapp_phone: normalizePhone(field('whatsapp')),
      });
      form.reset();
      setState('sent');
    } catch {
      setState('error');
    }
  }

  return (
    <form className="terminal" onSubmit={submit}>
      <div className="terminal-bar">
        <span />
        <span />
        <span />
        <code>almn://nuevo-proyecto</code>
      </div>
      <div className="terminal-body">
        <label>
          <span>&gt; nombre</span>
          <input name="nombre" required minLength={2} maxLength={120} autoComplete="name" placeholder="Tu nombre" />
        </label>
        <label>
          <span>&gt; email</span>
          <input name="email" type="email" required maxLength={254} autoComplete="email" placeholder="tu@email.com" />
        </label>
        <label>
          <span>&gt; whatsapp</span>
          <input
            name="whatsapp"
            type="tel"
            maxLength={20}
            autoComplete="tel"
            placeholder="Opcional, con código de país: +54 9 11 2233 4455"
          />
        </label>
        <label>
          <span>&gt; empresa</span>
          <input name="empresa" maxLength={120} autoComplete="organization" placeholder="Opcional" />
        </label>
        <label>
          <span>&gt; necesidad</span>
          <textarea
            name="mensaje"
            required
            minLength={5}
            maxLength={4000}
            rows={4}
            placeholder="¿Qué te gustaría resolver?"
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={state === 'sending'}>
          {state === 'sending' ? 'Enviando…' : 'Enviar señal'} <ArrowUpRight size={18} />
        </button>
        {state === 'sent' && (
          <p className="terminal-note terminal-ok" role="status">
            ✓ Señal recibida. Te contactaremos pronto.
          </p>
        )}
        {state === 'error' && (
          <p className="terminal-note terminal-error" role="alert">
            No pudimos enviar tu mensaje. Revisa los datos e intenta de nuevo.
          </p>
        )}
      </div>
    </form>
  );
}
