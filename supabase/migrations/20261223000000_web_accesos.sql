-- ALMN Projects · accesos y portal
-- Roles: admin (gestiona todo), funcionario (equipo interno), cliente (ve solo lo suyo).
-- Todas las tablas usan el prefijo web_ porque comparten base con otra aplicación.

-- ---------- Tipos ----------
create type public.web_role as enum ('admin', 'funcionario', 'cliente');
create type public.web_project_status as enum
  ('solicitado', 'en_analisis', 'en_desarrollo', 'en_revision', 'entregado', 'cancelado');
create type public.web_lead_status as enum ('nuevo', 'contactado', 'convertido', 'descartado');

-- ---------- Perfiles (1:1 con auth.users) ----------
create table public.web_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '' check (char_length(full_name) <= 120),
  company text not null default '' check (char_length(company) <= 120),
  phone text not null default '' check (char_length(phone) <= 40),
  role public.web_role not null default 'cliente',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index web_profiles_email_key on public.web_profiles (lower(email));
create index web_profiles_role_idx on public.web_profiles (role);

-- ---------- Proyectos ----------
create table public.web_projects (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.web_profiles (id) on delete restrict,
  assigned_to uuid references public.web_profiles (id) on delete set null,
  title text not null check (char_length(title) between 3 and 160),
  description text not null default '' check (char_length(description) <= 4000),
  service text not null default '' check (char_length(service) <= 80),
  status public.web_project_status not null default 'solicitado',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index web_projects_client_idx on public.web_projects (client_id);
create index web_projects_assigned_idx on public.web_projects (assigned_to);
create index web_projects_status_idx on public.web_projects (status, created_at desc);

-- ---------- Bitácora de cada proyecto ----------
create table public.web_project_updates (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.web_projects (id) on delete cascade,
  author_id uuid not null references public.web_profiles (id) on delete restrict,
  body text not null check (char_length(body) between 1 and 4000),
  internal boolean not null default false, -- true = nota interna, el cliente no la ve
  created_at timestamptz not null default now()
);
create index web_project_updates_project_idx on public.web_project_updates (project_id, created_at);
create index web_project_updates_author_idx on public.web_project_updates (author_id);

-- ---------- Solicitudes del formulario público ----------
create table public.web_contact_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  company text not null default '' check (char_length(company) <= 120),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  message text not null check (char_length(message) between 5 and 4000),
  status public.web_lead_status not null default 'nuevo',
  handled_by uuid references public.web_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index web_contact_requests_status_idx on public.web_contact_requests (status, created_at desc);
create index web_contact_requests_handled_idx on public.web_contact_requests (handled_by);

-- ---------- Funciones auxiliares ----------
create function public.web_current_role()
returns public.web_role
language sql stable security definer set search_path = ''
as $$
  select role from public.web_profiles where id = auth.uid() and active
$$;

create function public.web_is_staff()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.web_current_role() in ('admin', 'funcionario'), false)
$$;

create function public.web_touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger web_profiles_touch before update on public.web_profiles
  for each row execute function public.web_touch_updated_at();
create trigger web_projects_touch before update on public.web_projects
  for each row execute function public.web_touch_updated_at();
create trigger web_contact_requests_touch before update on public.web_contact_requests
  for each row execute function public.web_touch_updated_at();

-- Solo un admin puede cambiar rol, estado activo o email de un perfil.
create function public.web_guard_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (new.role, new.active, new.email) is distinct from (old.role, old.active, old.email)
     and coalesce(public.web_current_role() = 'admin', false) is false
     and auth.uid() is not null then
    raise exception 'Solo un administrador puede cambiar rol, estado o email';
  end if;
  return new;
end $$;
create trigger web_profiles_guard before update on public.web_profiles
  for each row execute function public.web_guard_profile();

-- Alta automática del perfil, solo para cuentas creadas desde este sitio
-- (metadata app = 'almn-web'), siempre con rol cliente.
create function public.web_handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.raw_user_meta_data ->> 'app' = 'almn-web' then
    insert into public.web_profiles (id, email, full_name, company)
    values (
      new.id,
      new.email,
      left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 120),
      left(coalesce(new.raw_user_meta_data ->> 'company', ''), 120)
    )
    on conflict (id) do nothing;
  end if;
  return new;
end $$;
create trigger web_on_auth_user_created after insert on auth.users
  for each row execute function public.web_handle_new_user();

revoke execute on function public.web_handle_new_user() from public, anon, authenticated;
revoke execute on function public.web_guard_profile() from public, anon, authenticated;

-- ---------- Permisos ----------
revoke all on public.web_profiles, public.web_projects, public.web_project_updates,
  public.web_contact_requests from anon, authenticated;
grant select, update on public.web_profiles to authenticated;
grant select, insert, update, delete on public.web_projects to authenticated;
grant select, insert, delete on public.web_project_updates to authenticated;
grant insert on public.web_contact_requests to anon, authenticated;
grant select, update, delete on public.web_contact_requests to authenticated;

alter table public.web_profiles enable row level security;
alter table public.web_projects enable row level security;
alter table public.web_project_updates enable row level security;
alter table public.web_contact_requests enable row level security;

-- Perfiles
create policy "perfil: ver el propio o staff ve todos" on public.web_profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.web_is_staff()));
create policy "perfil: editar el propio" on public.web_profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "perfil: admin edita todos" on public.web_profiles
  for update to authenticated
  using ((select public.web_current_role()) = 'admin')
  with check ((select public.web_current_role()) = 'admin');

-- Proyectos
create policy "proyecto: cliente ve los suyos, staff todos" on public.web_projects
  for select to authenticated
  using (client_id = (select auth.uid()) or (select public.web_is_staff()));
create policy "proyecto: cliente solicita uno propio" on public.web_projects
  for insert to authenticated
  with check (
    client_id = (select auth.uid())
    and status = 'solicitado'
    and assigned_to is null
    and (select public.web_current_role()) = 'cliente'
  );
create policy "proyecto: staff crea" on public.web_projects
  for insert to authenticated
  with check ((select public.web_is_staff()));
create policy "proyecto: staff edita" on public.web_projects
  for update to authenticated
  using ((select public.web_is_staff())) with check ((select public.web_is_staff()));
create policy "proyecto: admin elimina" on public.web_projects
  for delete to authenticated
  using ((select public.web_current_role()) = 'admin');

-- Bitácora
create policy "bitacora: staff ve todo, cliente lo público de sus proyectos" on public.web_project_updates
  for select to authenticated
  using (
    (select public.web_is_staff())
    or (
      not internal
      and exists (
        select 1 from public.web_projects p
        where p.id = project_id and p.client_id = (select auth.uid())
      )
    )
  );
create policy "bitacora: staff escribe" on public.web_project_updates
  for insert to authenticated
  with check (author_id = (select auth.uid()) and (select public.web_is_staff()));
create policy "bitacora: cliente comenta en sus proyectos" on public.web_project_updates
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and not internal
    and (select public.web_current_role()) = 'cliente'
    and exists (
      select 1 from public.web_projects p
      where p.id = project_id and p.client_id = (select auth.uid())
    )
  );
create policy "bitacora: admin elimina" on public.web_project_updates
  for delete to authenticated
  using ((select public.web_current_role()) = 'admin');

-- Solicitudes de contacto
create policy "contacto: cualquiera envía" on public.web_contact_requests
  for insert to anon, authenticated
  with check (status = 'nuevo' and handled_by is null);
create policy "contacto: staff ve" on public.web_contact_requests
  for select to authenticated
  using ((select public.web_is_staff()));
create policy "contacto: staff gestiona" on public.web_contact_requests
  for update to authenticated
  using ((select public.web_is_staff())) with check ((select public.web_is_staff()));
create policy "contacto: admin elimina" on public.web_contact_requests
  for delete to authenticated
  using ((select public.web_current_role()) = 'admin');
