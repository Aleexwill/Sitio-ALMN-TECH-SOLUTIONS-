'use client';
import { useEffect, useState } from 'react';
import { Download, Share, SquarePlus, X } from 'lucide-react';

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const KEY = 'almn-install-dismissed';
const SNOOZE_DAYS = 14;

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function snoozed() {
  const t = Number(localStorage.getItem(KEY) ?? 0);
  return Date.now() - t < SNOOZE_DAYS * 86_400_000;
}

/** Registra el service worker (necesario para instalar la app). */
export function useServiceWorker() {
  useEffect(() => {
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
}

/**
 * Aviso para instalar el portal como app: botón nativo en Android / Chrome / Edge,
 * e instrucciones en iPhone y iPad (Safari no tiene botón de instalación).
 */
export function InstallApp() {
  const [event, setEvent] = useState<InstallEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [hidden, setHidden] = useState(true);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (isStandalone() || snoozed()) return;
    const ua = navigator.userAgent;
    const isIos = /iphone|ipad|ipod/i.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
    if (isIos) {
      setIos(true);
      setHidden(false);
    }
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvent(e as InstallEvent);
      setHidden(false);
    };
    const onInstalled = () => {
      setDone(true);
      setEvent(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  function dismiss() {
    localStorage.setItem(KEY, String(Date.now()));
    setHidden(true);
  }

  async function install() {
    if (!event) return;
    await event.prompt();
    const { outcome } = await event.userChoice;
    if (outcome === 'accepted') setDone(true);
    else dismiss();
    setEvent(null);
  }

  if (done) {
    return (
      <div className="install-banner" role="status">
        <p>¡Listo! Ya puedes abrir ALMN Projects desde el ícono en tu pantalla de inicio.</p>
        <button type="button" className="icon-btn" aria-label="Cerrar" onClick={() => setDone(false)}>
          <X size={15} />
        </button>
      </div>
    );
  }
  if (hidden || (!event && !ios)) return null;

  return (
    <div className="install-banner" role="region" aria-label="Instalar la app">
      <img src="/icon-192.png" alt="" width="44" height="44" />
      <div className="install-text">
        <strong>Instala la app de ALMN Projects</strong>
        {ios ? (
          <p>
            Toca <Share size={14} aria-label="Compartir" /> <b>Compartir</b> en Safari y luego{' '}
            <SquarePlus size={14} aria-hidden="true" /> <b>Agregar a inicio</b>. Así entras a tus proyectos con un
            toque.
          </p>
        ) : (
          <p>Accede a tus proyectos, documentos y pagos con un toque, como una app más de tu celular o computadora.</p>
        )}
      </div>
      <div className="install-actions">
        {event && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void install()}>
            <Download size={15} /> Instalar
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={dismiss}>
          Ahora no
        </button>
      </div>
    </div>
  );
}
