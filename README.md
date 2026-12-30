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

## Documentos, flujogramas y comentarios

- En cada proyecto, el equipo agrega **documentos**: un HTML (por ejemplo, un artefacto de Claude descargado como `.html`, máx. 5 MB) que se guarda en el bucket privado `web-documentos`, o un **enlace público**.
- El HTML se muestra en un `iframe` aislado (`sandbox` sin `allow-same-origin`): no puede leer la sesión ni los datos del portal.
- Sobre el flujo, el equipo y el cliente marcan un punto y dejan **consultas, cambios solicitados o comentarios** (`web_document_comments`). Cada punto aparece como pin numerado, con respuestas, y el equipo lo marca como resuelto.
- Avisos: los comentarios del cliente avisan al equipo por email; las consultas y respuestas del equipo avisan al cliente. En documentos, enlaces y cronograma compartidos hay botones **Email** (RPC `web_notify_shared`) y **WhatsApp** (mensaje ya escrito).

## Cobros

- Admin → **Cobros**: cobros por proyecto de **pago único** (vencimiento) o **mensuales** (día de cobro, desde/hasta), en tablas `web_charges` y `web_charge_payments`.
- Estados calculados: pendiente, por vencer (7 días), vencido (con meses adeudados), pagado / al día, pausado y finalizado.
- **Recordar** abre WhatsApp con el monto, el vencimiento y los **datos de pago** (`web_settings.payment_info`), y guarda la fecha del último recordatorio.
- El cliente ve sus cobros y los datos de pago en la pestaña **Pagos** de su portal (solo lectura).

## Cronograma (Gantt)

- El cronograma se muestra como diagrama de Gantt con escala de días, semanas o meses según la duración, barras por estado, hitos (etapas de un día) y la línea de hoy.

## App instalable y uso en celular

- El portal es una app instalable (PWA): `public/manifest.webmanifest`, íconos `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` y un service worker mínimo (`public/sw.js`, sin caché, así los datos siempre están al día).
- El cliente ve un aviso **Instala la app**: con botón **Instalar** en Android, Chrome y Edge, y con instrucciones de "Agregar a inicio" en iPhone y iPad. "Ahora no" lo oculta por 14 días; no aparece si ya está instalada.
- Admin y portal se adaptan a celulares: pestañas desplazables, tablas como tarjetas, números en dos columnas y Gantt desplazable que arranca en la fecha de hoy.
- El **Resumen** del admin muestra los cobros vencidos, por vencer, por cobrar y cobrados este mes, con la lista de los que requieren atención y su botón **Recordar**.

## Corregir el email de un usuario

- Admin → **Usuarios** → lápiz: el **email** (usuario de ingreso) se puede editar. Lo cambia la función `web-create-client` (`action: 'email'`) en la cuenta de ingreso y en el perfil.
- Opción **enviar un acceso nuevo al email nuevo**: genera una contraseña temporal y la envía; si no, el usuario sigue con su contraseña de siempre.
- Se rechaza si el email ya lo usa otra cuenta, o si la cuenta también pertenece a otra aplicación del proyecto. Los avisos pendientes salen al email nuevo.

## Módulos, sub-etapas y etapas sin fecha

- **Módulos** (`web_project_phases`): un proyecto grande (por ejemplo, un ERP) se divide en módulos en orden — Presupuesto, Compras, Ventas — cada uno con sus etapas, estado y avance.
  - Un módulo pasa a «en curso» solo cuando empieza una de sus etapas, pero **se cierra solo a mano** (Completar e iniciar «siguiente»), así no se cierra antes de cargar todas sus etapas. Al cerrarlo, sus etapas abiertas quedan completadas, **comienza el siguiente** y se avisa al cliente por email (`modulo_completado`) si el cronograma está compartido. Si se reabre una etapa de un módulo completado, el módulo vuelve a «en curso».
  - El equipo los crea, ordena (↑ ↓) y completa con **Completar e iniciar «siguiente»**. Borrar un módulo no borra sus etapas.
- **Sub-etapas** (`parent_id`, un nivel): cualquier etapa se desglosa con **+ Sub-etapa**. La etapa principal toma su estado y su rango de fechas de sus sub-etapas.
- **Etapas sin fecha**: inicio y fin son opcionales. Las etapas sin fecha aparecen en la lista "Sin fecha todavía" y pasan al Gantt cuando se les asignan fechas.
- **Gantt**: filas de módulo con barra de avance, sub-etapas anidadas y botones para ver todo el proyecto o el desglose de un módulo.
- **Avance** (`web_project_progress`): promedio de las etapas sin sub-etapas, más cada módulo que aún no tiene etapas (pendiente 0 %, en curso 50 %, completado 100 %).

## Presentación del cronograma y PDF

- **Presentar / PDF** (en el cronograma del proyecto, para el equipo y para el cliente) abre `/cronograma?proyecto=<id>` en otra pestaña: una vista limpia con logo, cliente, avance, fechas de inicio y fin, módulo actual, la línea de módulos, el Gantt y la tabla de etapas, sin botones de edición.
- **Pantalla completa** para mostrarlo en una reunión o al compartir pantalla (en los navegadores que lo permiten).
- **Descargar PDF** abre la ventana de impresión: elegir «Guardar como PDF». Sale en A4 apaisado, con los colores de la marca y el detalle de etapas en una página aparte.
- Acceso: requiere sesión. El equipo ve cualquier proyecto; el cliente solo los suyos y únicamente con el cronograma compartido.

## Presupuestos con firma digital

- **Dónde**: en el detalle de cada proyecto (solo admin), sección **Presupuestos**. El cliente los ve en su portal, pestaña **Presupuestos**, y en `/presupuesto?id=<id>`.
- **Asistente**: elige el tipo de proyecto (ERP, sitio web, tienda online, app/portal, sistema a medida, integración) o usa los módulos del cronograma del proyecto. Marcas los módulos y ajustas las horas, la tarifa por hora, las horas semanales del equipo y el inicio. Con eso completa:
  - los ítems (horas × tarifa);
  - el cronograma propuesto, con los módulos en secuencia y, si quieres, el desglose de cada uno en análisis, desarrollo y pruebas;
  - las condiciones y la validez (15 días).
  - Todo queda editable.
- **Cronograma propuesto** (`web_quote_stages`): el cliente lo ve en el Gantt del presupuesto y forma parte de lo que firma. **Al firmar se copia al cronograma del proyecto**:
  - reutiliza los módulos que ya existen con el mismo nombre y crea los que faltan;
  - no duplica etapas;
  - comparte el cronograma con el cliente;
  - si se firma después del inicio previsto, corre todas las fechas para empezar ese día.
- **Ciclo**:
  - Borrador → **Enviar al cliente** → Pendiente de firma → Aprobado y firmado, o Rechazado (con motivo).
  - Un enviado se puede **retirar** para editarlo.
  - Cualquiera se puede **anular**.
  - **Duplicar** crea otra versión como borrador.
  - Solo los borradores se borran.
- **Firma**: el cliente dibuja su firma (dedo, lápiz o mouse), escribe su nombre (y documento opcional) y acepta. Se guardan:
  - la firma (PNG);
  - el nombre y el documento;
  - la fecha y hora;
  - la IP;
  - un **código de verificación** (SHA-256 del contenido firmado).
  - El presupuesto queda bloqueado en la base; la página muestra si el contenido sigue coincidiendo con lo firmado.
- **Avisos por email**:
  - al cliente cuando se le envía (botón Email/WhatsApp);
  - a los admins cuando lo firma o lo rechaza.
- **PDF**: Descargar PDF en A4 vertical, con logo, contacto, detalle, totales con impuesto, cronograma, condiciones y bloque de firma.

## Datos de la empresa

En **Configuración → Datos de la empresa**: razón social, identificación fiscal, email, teléfono, web y dirección. Se muestran junto al logo en los PDF de cronogramas y presupuestos y en el pie de los emails.

## Servicios y moneda

- **Admin → Servicios**: el catálogo de servicios (`web_services`).
  - Puedes agregar, editar, reordenar, ocultar y borrar.
  - Cada servicio tiene nombre, descripción, etiquetas y un precio de referencia opcional (por h, mes, proyecto…) en la moneda que elijas.
  - Los activos se muestran en la sección **Soluciones** del sitio y en los selectores de servicio al crear o solicitar un proyecto. Se leen con `web_public_services()`, que no expone los precios.
  - En el editor de presupuestos, **+ Agregar un servicio…** suma el servicio como ítem, con su precio si la moneda coincide.
- **Moneda**:
  - Presupuestos y cobros se pueden hacer en dólares (USD), guaraníes (PYG) y otras monedas.
  - La moneda predeterminada se elige en **Configuración → Datos de la empresa**.
  - Los guaraníes se muestran sin decimales («Gs. 1.500.000»).
  - El asistente sugiere una tarifa por hora según la moneda: 25 USD o Gs. 180.000.

## Casos de prueba (pruebas del cliente)

- **Equipo**:
  - Carga los casos en el detalle de cada proyecto o en **Admin → Pruebas**. Cada caso tiene título, módulo opcional, prioridad, fecha límite, condiciones previas, pasos (uno por línea) y resultado esperado.
  - Se numeran por proyecto (CP-001…) y quedan como borrador hasta que se tocan **Enviar al cliente**.
  - Después se avisa al cliente por email o WhatsApp.
- **Cliente**: en su portal, pestaña **Pruebas**, ve el resumen (por probar, con falla, aprobados y avance) y ejecuta cada caso.
  - Marca **Funcionó**, **Falló** o **No pude probarlo**.
  - En los dos últimos el comentario es obligatorio.
  - Puede adjuntar hasta 6 capturas de 5 MB. Se guardan en el bucket privado `web-pruebas`, en `<proyecto>/<caso>/`.
- **Falla**:
  - El equipo recibe un email.
  - El caso aparece en **Admin → Pruebas → Para corregir**.
  - Al tocar **Corregido**, con un comentario de qué se arregló, el caso vuelve al cliente como intento siguiente.
  - Un caso aprobado también se puede reabrir.
- **Historial**: cada resultado y cada corrección quedan en `web_test_runs`.
- **Reglas**:
  - Los resultados solo se registran con `web_record_test_result`: solo el cliente del proyecto, solo si el caso está por probar y solo con capturas de su carpeta.
  - Las correcciones solo con `web_retest_test_case`, y solo el equipo.
  - Nadie puede cambiar el estado a mano.
