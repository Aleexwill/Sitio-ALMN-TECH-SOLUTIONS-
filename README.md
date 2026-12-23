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
