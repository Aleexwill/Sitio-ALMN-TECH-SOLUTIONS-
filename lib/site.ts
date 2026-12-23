// Contenido editable del sitio. Ajusta textos y datos de contacto aquí.

export const contact = {
  // Canales visibles en la sección de contacto (el formulario guarda en la base de datos).
  email: '', // ej. 'contacto@tudominio.com'
  whatsapp: '', // solo números con código de país, ej. '5491100000000'
};

export const signals = [
  { id: 'IN-01', text: 'Procesos manuales que consumen horas cada semana.' },
  { id: 'IN-02', text: 'Sistemas que no se comunican entre sí.' },
  { id: 'IN-03', text: 'Datos dispersos y difíciles de interpretar.' },
  { id: 'IN-04', text: 'Infraestructura que no acompaña el crecimiento.' },
];

export const solutions = [
  {
    id: 'MOD-01',
    title: 'Desarrollo de software',
    text: 'Aplicaciones web, móviles y plataformas a medida de cada operación.',
    tags: ['Web', 'Móvil', 'APIs'],
  },
  {
    id: 'MOD-02',
    title: 'Automatización de procesos',
    text: 'Flujos que eliminan tareas repetitivas y reducen errores.',
    tags: ['Workflows', 'Integraciones', 'Bots'],
  },
  {
    id: 'MOD-03',
    title: 'Cloud e infraestructura',
    text: 'Servidores, despliegues y redes preparados para escalar.',
    tags: ['Cloud', 'DevOps', 'Redes'],
  },
  {
    id: 'MOD-04',
    title: 'Datos e inteligencia artificial',
    text: 'Tableros, análisis y modelos que convierten datos en decisiones.',
    tags: ['BI', 'Analítica', 'IA'],
  },
  {
    id: 'MOD-05',
    title: 'Ciberseguridad',
    text: 'Protección de accesos, información y continuidad operativa.',
    tags: ['Auditoría', 'Accesos', 'Respaldo'],
  },
  {
    id: 'MOD-06',
    title: 'Consultoría y soporte',
    text: 'Acompañamiento técnico para planificar, operar y evolucionar.',
    tags: ['Estrategia', 'Soporte', 'Capacitación'],
  },
];

export const steps = [
  { title: 'Diagnosticar', text: 'Entendemos el contexto, los procesos y los objetivos.' },
  { title: 'Diseñar', text: 'Definimos la arquitectura y el plan de trabajo.' },
  { title: 'Desarrollar', text: 'Construimos por etapas, con entregas visibles.' },
  { title: 'Integrar', text: 'Conectamos la solución con tus sistemas y equipos.' },
  { title: 'Evolucionar', text: 'Medimos, mantenemos y escalamos.' },
];

export const outputs = [
  { id: 'OUT-01', title: 'Eficiencia', text: 'Menos tareas manuales, más tiempo para lo importante.' },
  { id: 'OUT-02', title: 'Visibilidad', text: 'Información confiable, disponible cuando la necesitas.' },
  { id: 'OUT-03', title: 'Escalabilidad', text: 'Tecnología que crece al ritmo de tu proyecto.' },
  { id: 'OUT-04', title: 'Seguridad', text: 'Sistemas protegidos y operación continua.' },
];
