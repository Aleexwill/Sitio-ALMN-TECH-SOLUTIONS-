-- ALMN Projects · consultas de administración
-- Ejecutar en Supabase → SQL Editor (proyecto "Almnet One Project").
-- Reemplaza los valores entre <...> antes de ejecutar.

-- =========================================================
-- 1. ACCESOS Y ROLES
-- =========================================================

-- 1.1 Dar rol de administrador (primer admin: la persona se registra en /acceso y luego se ejecuta esto)
update public.web_profiles set role = 'admin' where lower(email) = lower('<email>');

-- 1.2 Dar rol de funcionario
update public.web_profiles set role = 'funcionario' where lower(email) = lower('<email>');

-- 1.3 Volver a cliente
update public.web_profiles set role = 'cliente' where lower(email) = lower('<email>');

-- 1.4 Desactivar / reactivar el acceso (no borra datos)
update public.web_profiles set active = false where lower(email) = lower('<email>');
update public.web_profiles set active = true  where lower(email) = lower('<email>');

-- 1.5 Dar acceso web a una cuenta que ya existe en auth (p. ej. creada desde otra app)
insert into public.web_profiles (id, email, role)
select id, email, 'cliente' from auth.users where lower(email) = lower('<email>')
on conflict (id) do nothing;

-- 1.6 Usuarios por rol
select role, count(*) filter (where active) as activos, count(*) filter (where not active) as inactivos
from public.web_profiles group by role order by role;

-- 1.7 Listado de usuarios con último ingreso
select p.full_name, p.email, p.company, p.role, p.active, p.created_at, u.last_sign_in_at,
       u.email_confirmed_at is not null as email_confirmado
from public.web_profiles p join auth.users u on u.id = p.id
order by p.role, p.created_at desc;

-- 1.8 Cuentas registradas que no confirmaron su email
select p.email, p.created_at from public.web_profiles p join auth.users u on u.id = p.id
where u.email_confirmed_at is null order by p.created_at desc;

-- =========================================================
-- 2. PROYECTOS
-- =========================================================

-- 2.1 Proyectos por estado
select status, count(*) from public.web_projects group by status order by status;

-- 2.2 Proyectos activos con cliente y responsable
select pr.title, pr.status, c.full_name as cliente, c.company, s.full_name as responsable, pr.updated_at
from public.web_projects pr
join public.web_profiles c on c.id = pr.client_id
left join public.web_profiles s on s.id = pr.assigned_to
where pr.status not in ('entregado', 'cancelado')
order by pr.updated_at desc;

-- 2.3 Solicitudes de clientes sin asignar
select pr.title, c.email as cliente, pr.created_at
from public.web_projects pr join public.web_profiles c on c.id = pr.client_id
where pr.assigned_to is null and pr.status = 'solicitado'
order by pr.created_at;

-- 2.4 Carga de trabajo por funcionario
select s.full_name, s.email, count(pr.id) as proyectos_activos
from public.web_profiles s
left join public.web_projects pr on pr.assigned_to = s.id and pr.status not in ('entregado', 'cancelado')
where s.role in ('admin', 'funcionario') and s.active
group by s.id order by proyectos_activos desc;

-- 2.5 Proyectos de un cliente
select pr.title, pr.status, pr.created_at from public.web_projects pr
join public.web_profiles c on c.id = pr.client_id
where lower(c.email) = lower('<email>') order by pr.created_at desc;

-- 2.6 Proyectos sin novedades hace más de 7 días
select pr.title, pr.status, max(u.created_at) as ultima_novedad
from public.web_projects pr left join public.web_project_updates u on u.project_id = pr.id
where pr.status not in ('entregado', 'cancelado')
group by pr.id
having coalesce(max(u.created_at), pr.created_at) < now() - interval '7 days'
order by ultima_novedad nulls first;

-- 2.7 Bitácora completa de un proyecto (incluye notas internas)
select u.created_at, a.full_name as autor, a.role, u.internal, u.body
from public.web_project_updates u join public.web_profiles a on a.id = u.author_id
where u.project_id = '<project_id>' order by u.created_at;

-- =========================================================
-- 3. SOLICITUDES DEL FORMULARIO PÚBLICO
-- =========================================================

-- 3.1 Solicitudes nuevas
select name, company, email, message, created_at from public.web_contact_requests
where status = 'nuevo' order by created_at desc;

-- 3.2 Embudo de solicitudes
select status, count(*) from public.web_contact_requests group by status;

-- 3.3 Solicitudes por mes
select date_trunc('month', created_at)::date as mes, count(*) from public.web_contact_requests
group by 1 order by 1 desc;

-- =========================================================
-- 4. NOTIFICACIONES
-- =========================================================

-- 4.1 Dominio del sitio (para los enlaces de los emails) y remitente
insert into public.web_settings values ('site_url', 'https://<tu-dominio>')
  on conflict (key) do update set value = excluded.value;
insert into public.web_settings values ('notify_from', 'ALMN Projects <notificaciones@<tu-dominio>>')
  on conflict (key) do update set value = excluded.value;

-- 4.2 Estado de la cola
select status, count(*) from public.web_notifications group by status;

-- 4.3 Últimos errores de envío
select n.event, p.email, n.attempts, n.last_error, n.created_at
from public.web_notifications n join public.web_profiles p on p.id = n.recipient_id
where n.status = 'error' order by n.created_at desc limit 20;

-- 4.4 Reintentar los que fallaron y despertar al notificador
update public.web_notifications set status = 'pendiente', attempts = 0 where status = 'error';
select public.web_kick_notifier();

-- 4.5 Clientes que aceptaron avisos por WhatsApp
select full_name, email, '+' || whatsapp_phone as whatsapp, whatsapp_opt_in_at
from public.web_profiles where notify_whatsapp and whatsapp_phone <> '' order by full_name;

-- =========================================================
-- 5. MANTENIMIENTO
-- =========================================================

-- 5.1 Borrar los datos de prueba (usuarios qa-*@almn-test.dev)
delete from public.web_projects where client_id in
  (select id from public.web_profiles where email like 'qa-%@almn-test.dev');
delete from public.web_contact_requests where email like 'qa-%@almn-test.dev';
delete from auth.users where email like 'qa-%@almn-test.dev';
