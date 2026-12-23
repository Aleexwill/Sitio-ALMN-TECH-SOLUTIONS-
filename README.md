# ALMN PROJECTS

Sitio de soluciones tecnológicas en español. El recorrido de la página es un circuito de información: entrada → señal → procesamiento → flujo → salida → conexión, con una pista que se energiza al hacer scroll.

## Desarrollo

npm install
npm run dev

## Compilación

npm run build

## Contenido

Textos, servicios y datos de contacto se editan en `lib/site.ts`. El formulario de contacto se activa al completar `contact.email` o `contact.whatsapp`.

## Vercel

Vercel usa vercel.json y npm run build:vercel para exportar la página a dist/client. Usar Node.js 22. El comando npm run build conserva la salida de Sites.


## Portal y panel de administración

| Ruta | Quién | Qué hace |
|---|---|---|
| `/acceso` | Todos | Ingreso, registro de clientes y recuperación de contraseña |
| `/portal` | Cliente | Ver sus proyectos y novedades, comentar, solicitar proyectos, editar sus datos |
| `/admin` | Funcionario y admin | Resumen, solicitudes del formulario, proyectos (estado, responsable, bitácora con notas internas) |
| `/admin` → Usuarios | Solo admin | Cambiar roles (cliente / funcionario / admin) y desactivar accesos |

Base de datos: Supabase, proyecto "Almnet One Project", tablas con prefijo `web_`
(`web_profiles`, `web_projects`, `web_project_updates`, `web_contact_requests`).
Los permisos se aplican en la base con RLS, no solo en la interfaz.

- Migraciones: `supabase/migrations/`
- Consultas útiles (crear el primer admin, reportes, limpieza): `supabase/queries.sql`
- Cliente y consultas del frontend: `lib/supabase.ts` y `lib/db.ts`

Las personas se registran en `/acceso` como clientes; un admin les cambia el rol desde el panel.
El primer admin se crea con la consulta 1.1 de `supabase/queries.sql`.

## Notificaciones

**Email (Resend), automático.** Cada evento (solicitud nueva, cliente registrado, proyecto solicitado o creado,
cambio de estado, asignación, novedad, comentario del cliente, enlace compartido) se encola en
`web_notifications` y la Edge Function `web-notify` lo envía con Resend. Cada usuario puede desactivar
los emails desde su portal. El registro se ve en `/admin` → Notificaciones (solo admin).

Configuración (una sola vez):
1. En Resend, verificar el dominio de envío.
2. Supabase → Edge Functions → Secrets: `RESEND_API_KEY` (y opcionalmente `NOTIFY_FROM`).
3. Consultas 4.1 de `supabase/queries.sql`: dominio del sitio y remitente.

Mientras falte algo de esto, los avisos quedan en cola y salen después (consulta 4.4).

**WhatsApp, sin costo.** El cliente activa los avisos y carga su número en su portal (queda registrado su consentimiento).
En `/admin`, cada proyecto tiene el botón "Avisar por WhatsApp", que abre el chat con el mensaje y el enlace
directo ya escritos. Las solicitudes del formulario con WhatsApp tienen "Responder por WhatsApp".

**Enlaces directos y compartidos.** Los avisos llevan a `/portal?proyecto=<id>` (si no hay sesión, pasa por
`/acceso` y vuelve). En cada proyecto, el equipo comparte enlaces (entregas, demos, carpetas) que el cliente ve en su portal.
