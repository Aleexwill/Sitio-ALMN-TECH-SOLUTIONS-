// Asistente de presupuestos: a partir de una plantilla (o de los módulos del proyecto) arma los ítems
// (horas × tarifa) y el cronograma propuesto (módulos en secuencia según las horas semanales del equipo).
import type { QuoteItemFields, QuoteStageFields } from './quotes';

export interface AssistantModule {
  title: string;
  hours: number;
  detail?: string;
  /** Viene marcado por defecto. */
  on?: boolean;
}

export interface QuoteTemplate {
  id: string;
  label: string;
  intro: string;
  modules: AssistantModule[];
}

export const QUOTE_TEMPLATES: QuoteTemplate[] = [
  {
    id: 'erp',
    label: 'ERP / sistema de gestión',
    intro:
      'Desarrollo de un sistema de gestión a medida, por módulos. Cada módulo se entrega funcionando y probado antes de comenzar el siguiente.',
    modules: [
      {
        title: 'Relevamiento y diseño funcional',
        hours: 24,
        on: true,
        detail: 'Entrevistas, procesos actuales y diseño de pantallas',
      },
      { title: 'Usuarios, roles y permisos', hours: 24, on: true },
      { title: 'Clientes y proveedores', hours: 30, on: true },
      { title: 'Presupuestos', hours: 60, on: true, detail: 'Cómputo, partidas, cotizaciones y aprobación' },
      { title: 'Compras', hours: 60, on: true, detail: 'Pedidos, órdenes de compra y recepción' },
      { title: 'Ventas y facturación', hours: 80, on: true },
      { title: 'Inventario y stock', hours: 60 },
      { title: 'Tesorería y caja', hours: 50 },
      { title: 'Reportes y tableros', hours: 40, on: true },
      { title: 'Migración de datos', hours: 30 },
      { title: 'Capacitación y puesta en marcha', hours: 16, on: true },
    ],
  },
  {
    id: 'web',
    label: 'Sitio web institucional',
    intro: 'Diseño y desarrollo del sitio web, adaptado a celulares y listo para posicionarse en buscadores.',
    modules: [
      { title: 'Diseño de la experiencia y la interfaz', hours: 24, on: true },
      { title: 'Desarrollo y maquetado', hours: 40, on: true },
      { title: 'Contenidos y SEO', hours: 12, on: true },
      { title: 'Formularios e integraciones', hours: 8, on: true, detail: 'Contacto, WhatsApp, analítica' },
      { title: 'Blog / novedades', hours: 16 },
      { title: 'Publicación, dominio y correo', hours: 6, on: true },
    ],
  },
  {
    id: 'tienda',
    label: 'Tienda online',
    intro: 'Tienda online con catálogo, carrito, pagos y panel para administrar productos y pedidos.',
    modules: [
      { title: 'Diseño de la tienda', hours: 30, on: true },
      { title: 'Catálogo y productos', hours: 40, on: true },
      { title: 'Carrito y checkout', hours: 40, on: true },
      { title: 'Medios de pago y envíos', hours: 30, on: true },
      { title: 'Panel de administración y pedidos', hours: 30, on: true },
      { title: 'Integración con stock o facturación', hours: 30 },
      { title: 'Publicación y capacitación', hours: 8, on: true },
    ],
  },
  {
    id: 'portal',
    label: 'App / portal de clientes',
    intro: 'Aplicación web con acceso para clientes y panel de administración, instalable en el celular.',
    modules: [
      { title: 'Diseño de la experiencia y la interfaz', hours: 30, on: true },
      { title: 'Acceso, usuarios y permisos', hours: 24, on: true },
      { title: 'Portal de clientes', hours: 50, on: true },
      { title: 'Panel de administración', hours: 50, on: true },
      { title: 'Notificaciones por email y WhatsApp', hours: 20, on: true },
      { title: 'Pagos en línea', hours: 30 },
      { title: 'Publicación y capacitación', hours: 10, on: true },
    ],
  },
  {
    id: 'medida',
    label: 'Sistema a medida',
    intro: 'Desarrollo de un sistema a medida según el relevamiento de tus procesos.',
    modules: [
      { title: 'Relevamiento y análisis', hours: 20, on: true },
      { title: 'Diseño de pantallas y datos', hours: 24, on: true },
      { title: 'Desarrollo', hours: 120, on: true },
      { title: 'Pruebas y ajustes', hours: 24, on: true },
      { title: 'Capacitación y puesta en marcha', hours: 12, on: true },
    ],
  },
  {
    id: 'integracion',
    label: 'Integración / automatización',
    intro: 'Conexión entre sistemas y automatización de tareas manuales.',
    modules: [
      { title: 'Relevamiento de sistemas y datos', hours: 12, on: true },
      { title: 'Desarrollo de la integración', hours: 40, on: true },
      { title: 'Pruebas con datos reales', hours: 12, on: true },
      { title: 'Monitoreo y alertas', hours: 8, on: true },
    ],
  },
];

export const DEFAULT_TERMS = [
  'Forma de pago: 50 % al aprobar el presupuesto y 50 % a la entrega final.',
  'El cronograma comienza el día de la aprobación; cada módulo se entrega funcionando antes de iniciar el siguiente.',
  'Incluye 30 días de soporte posteriores a la entrega para corregir errores.',
  'Los cambios de alcance fuera de lo detallado se presupuestan por separado.',
].join('\n');

export interface AssistantInput {
  modules: AssistantModule[];
  rate: number;
  weeklyHours: number;
  start: string; // YYYY-MM-DD
  /** Dividir cada módulo en Análisis / Desarrollo / Pruebas en el cronograma. */
  breakdown: boolean;
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};

/** Próximo lunes (o hoy si es lunes): un buen inicio por defecto. */
export function nextMonday() {
  const d = new Date();
  const add = (8 - d.getDay()) % 7;
  d.setDate(d.getDate() + add);
  return d.toLocaleDateString('en-CA');
}

export function inDays(n: number) {
  return addDays(new Date().toLocaleDateString('en-CA'), n);
}

export function buildQuote({ modules, rate, weeklyHours, start, breakdown }: AssistantInput) {
  const items: QuoteItemFields[] = modules.map((m) => ({
    description: m.title,
    detail: m.detail ?? '',
    quantity: m.hours,
    unit: 'h',
    unit_price: rate,
  }));

  const stages: QuoteStageFields[] = [];
  let cursor = start;
  const perWeek = Math.max(weeklyHours, 1);
  for (const m of modules) {
    // Días corridos del módulo (mínimo 3) según la dedicación semanal.
    const days = Math.max(3, Math.ceil((m.hours / perWeek) * 7));
    if (breakdown && days >= 6) {
      const a = Math.max(1, Math.round(days * 0.2));
      const t = Math.max(1, Math.round(days * 0.2));
      const d = days - a - t;
      const parts: [string, number][] = [
        ['Análisis y diseño', a],
        ['Desarrollo', d],
        ['Pruebas y entrega', t],
      ];
      for (const [title, n] of parts) {
        stages.push({ phase_title: m.title, title, detail: '', start_date: cursor, end_date: addDays(cursor, n - 1) });
        cursor = addDays(cursor, n);
      }
    } else {
      stages.push({
        phase_title: m.title,
        title: m.title,
        detail: m.detail ?? '',
        start_date: cursor,
        end_date: addDays(cursor, days - 1),
      });
      cursor = addDays(cursor, days);
    }
  }
  const hours = modules.reduce((s, m) => s + m.hours, 0);
  const end = stages.length ? stages[stages.length - 1].end_date : null;
  return { items, stages, hours, end };
}
