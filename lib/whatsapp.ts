// WhatsApp sin costo: enlaces wa.me que abren el chat con el mensaje ya escrito.
// La persona del equipo revisa y toca "Enviar" desde su propio WhatsApp.

/** Deja solo dígitos (formato internacional sin "+", ej. 5491122334455). '' si no es válido. */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '').replace(/^00/, '');
  return /^[0-9]{8,15}$/.test(digits) ? digits : '';
}

export function whatsappUrl(phone: string, message: string): string {
  return `https://wa.me/${normalizePhone(phone)}?text=${encodeURIComponent(message)}`;
}

/** Enlace directo al proyecto en el portal del cliente. */
export function portalProjectUrl(projectId: string): string {
  return `${window.location.origin}/portal?proyecto=${encodeURIComponent(projectId)}`;
}
