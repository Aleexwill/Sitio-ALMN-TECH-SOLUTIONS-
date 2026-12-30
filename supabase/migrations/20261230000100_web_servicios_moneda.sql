-- ALMN Projects · catálogo de servicios editable desde el panel y moneda predeterminada.
--
-- Servicios: se muestran en la sección "Soluciones" del sitio, en los formularios de proyecto
-- (admin y cliente) y en el editor de presupuestos (con precio de referencia, solo para el admin).
-- Moneda predeterminada: la usan los presupuestos y cobros nuevos (USD o guaraníes, entre otras).

-- ---------- Moneda predeterminada ----------
alter table public.web_settings drop constraint web_settings_key_check;
alter table public.web_settings add constraint web_settings_key_check check (key = any (array[
  'site_url', 'notify_from', 'payment_info',
  'company_name', 'company_email', 'company_phone', 'company_web', 'company_address', 'company_tax_id',
  'default_currency'
]));
alter table public.web_settings drop constraint web_settings_value_ok;
alter table public.web_settings add constraint web_settings_value_ok check (
  case key
    when 'site_url' then value ~ '^https://[a-z0-9.-]+(:[0-9]+)?/?$'
    when 'notify_from' then value ~ '^([^<>]{1,80} <)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$'
    when 'payment_info' then char_length(value) <= 1000
    when 'company_email' then value ~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$'
    when 'company_phone' then value ~ '^\+?[0-9 ()-]{6,24}$'
    when 'company_web' then value ~ '^https?://[^\s]{3,200}$'
    when 'company_name' then char_length(value) between 2 and 120
    when 'company_address' then char_length(value) <= 200
    when 'company_tax_id' then char_length(value) <= 60
    when 'default_currency' then value ~ '^[A-Z]{3}$'
    else true
  end
);

-- ---------- Servicios ----------
create table public.web_services (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 2 and 80),
  description text not null default '' check (char_length(description) <= 400),
  tags text[] not null default '{}' check (cardinality(tags) <= 8),
  -- Precio de referencia para los presupuestos (opcional, no se muestra en el sitio).
  price numeric(14,2) check (price >= 0),
  price_unit text not null default '' check (char_length(price_unit) <= 20),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index web_services_title_key on public.web_services (lower(btrim(title)));
create trigger web_services_touch before update on public.web_services
  for each row execute function public.web_touch_updated_at();

revoke all on public.web_services from anon, authenticated;
grant select, insert, update, delete on public.web_services to authenticated;
alter table public.web_services enable row level security;
create policy "servicio: admin gestiona" on public.web_services
  for all to authenticated
  using ((select public.web_current_role()) = 'admin')
  with check ((select public.web_current_role()) = 'admin');

-- Lista pública (sitio y formularios): solo los activos y sin precios.
create function public.web_public_services()
returns table (id uuid, title text, description text, tags text[], "position" integer)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.title, s.description, s.tags, s.position
  from public.web_services s where s.active
  order by s.position, s.created_at
$$;
revoke execute on function public.web_public_services() from public;
grant execute on function public.web_public_services() to anon, authenticated;

-- Servicios que ya mostraba el sitio.
insert into public.web_services (title, description, tags, position) values
  ('Desarrollo de software', 'Aplicaciones web, móviles y plataformas a medida de cada operación.', '{Web,Móvil,APIs}', 1),
  ('Automatización de procesos', 'Flujos que eliminan tareas repetitivas y reducen errores.', '{Workflows,Integraciones,Bots}', 2),
  ('Cloud e infraestructura', 'Servidores, despliegues y redes preparados para escalar.', '{Cloud,DevOps,Redes}', 3),
  ('Datos e inteligencia artificial', 'Tableros, análisis y modelos que convierten datos en decisiones.', '{BI,Analítica,IA}', 4),
  ('Ciberseguridad', 'Protección de accesos, información y continuidad operativa.', '{Auditoría,Accesos,Respaldo}', 5),
  ('Consultoría y soporte', 'Acompañamiento técnico para planificar, operar y evolucionar.', '{Estrategia,Soporte,Capacitación}', 6);
