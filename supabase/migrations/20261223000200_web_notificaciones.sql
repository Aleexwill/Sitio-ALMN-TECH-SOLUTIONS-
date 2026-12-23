-- ALMN Projects · notificaciones (fase 1)
-- Email con Resend mediante una cola en la base + Edge Function "web-notify".
-- WhatsApp: preferencias y número del cliente (el envío se hace con un botón wa.me desde el panel).

create extension if not exists pg_net with schema extensions;

-- ---------- Preferencias de contacto ----------
alter table public.web_profiles
  add column notify_email boolean not null default true,
  add column notify_whatsapp boolean not null default false,
  add column whatsapp_phone text not null default '' check (whatsapp_phone ~ '^([0-9]{8,15})?$'),
  add column whatsapp_opt_in_at timestamptz;

alter table public.web_contact_requests
  add column whatsapp_phone text not null default '' check (whatsapp_phone ~ '^([0-9]{8,15})?$');

-- ---------- Configuración (editable por SQL) ----------
create table public.web_settings (
  key text primary key check (key in ('site_url', 'notify_from')),
  value text not null
);
alter table public.web_settings enable row level security;
revoke all on public.web_settings from anon, authenticated;
-- Ejemplo (ver supabase/queries.sql):
-- insert into public.web_settings values ('site_url', 'https://tudominio.com')
--   on conflict (key) do update set value = excluded.value;

-- ---------- Enlaces compartidos por proyecto ----------
create table public.web_project_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.web_projects (id) on delete cascade,
  added_by uuid not null references public.web_profiles (id) on delete restrict,
  title text not null check (char_length(title) between 2 and 120),
  url text not null check (url ~* '^https?://[^\s]+$' and char_length(url) <= 2000),
  created_at timestamptz not null default now()
);
create index web_project_links_project_idx on public.web_project_links (project_id, created_at desc);
create index web_project_links_added_by_idx on public.web_project_links (added_by);

revoke all on public.web_project_links from anon, authenticated;
grant select, insert, delete on public.web_project_links to authenticated;
alter table public.web_project_links enable row level security;

create policy "enlace: staff ve todo, cliente los de sus proyectos" on public.web_project_links
  for select to authenticated
  using (
    (select public.web_is_staff())
    or exists (
      select 1 from public.web_projects p
      where p.id = project_id and p.client_id = (select auth.uid())
    )
  );
create policy "enlace: staff agrega" on public.web_project_links
  for insert to authenticated
  with check (added_by = (select auth.uid()) and (select public.web_is_staff()));
create policy "enlace: staff elimina" on public.web_project_links
  for delete to authenticated
  using ((select public.web_is_staff()));

-- ---------- Cola de notificaciones ----------
create type public.web_notification_status as enum ('pendiente', 'enviando', 'enviado', 'error');

create table public.web_notifications (
  id uuid primary key default gen_random_uuid(),
  event text not null,
  recipient_id uuid not null references public.web_profiles (id) on delete cascade,
  channel text not null default 'email' check (channel in ('email')),
  dedupe_key text not null,
  payload jsonb not null default '{}',
  status public.web_notification_status not null default 'pendiente',
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  unique (dedupe_key, recipient_id, channel)
);
create index web_notifications_pending_idx on public.web_notifications (created_at)
  where status in ('pendiente', 'enviando');
create index web_notifications_recipient_idx on public.web_notifications (recipient_id);

revoke all on public.web_notifications from anon, authenticated;
grant select on public.web_notifications to authenticated;
alter table public.web_notifications enable row level security;
create policy "notificaciones: admin ve el registro" on public.web_notifications
  for select to authenticated
  using ((select public.web_current_role()) = 'admin');

-- Despierta a la Edge Function. Solo envía lo que ya está en la cola,
-- así que llamarla de más no genera emails duplicados ni falsos.
create function public.web_kick_notifier()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform net.http_post(
    url := 'https://jdfvgxwoyaqitdkvwyfd.supabase.co/functions/v1/web-notify',
    body := '{}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000
  );
end $$;

-- Encola una notificación por email si el destinatario está activo y acepta emails.
create function public.web_enqueue(p_event text, p_recipient uuid, p_dedupe text, p_payload jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.web_notifications (event, recipient_id, dedupe_key, payload)
  select p_event, pr.id, p_dedupe, p_payload
  from public.web_profiles pr
  where pr.id = p_recipient and pr.active and pr.notify_email
    and pr.id is distinct from auth.uid() -- nadie se notifica a sí mismo
  on conflict (dedupe_key, recipient_id, channel) do nothing;
end $$;

-- Encola para todo el equipo (o solo admins).
create function public.web_enqueue_staff(p_event text, p_dedupe text, p_payload jsonb, p_only_admins boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  for r in
    select id from public.web_profiles
    where active and (role = 'admin' or (not p_only_admins and role = 'funcionario'))
  loop
    perform public.web_enqueue(p_event, r.id, p_dedupe, p_payload);
  end loop;
end $$;

-- ---------- Disparadores de eventos ----------

-- Solicitud nueva desde el formulario público → equipo
create function public.web_on_lead()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform public.web_enqueue_staff('lead_nuevo', 'lead:' || new.id,
    jsonb_build_object('name', new.name, 'company', new.company, 'email', new.email,
                       'whatsapp', new.whatsapp_phone, 'message', left(new.message, 600)));
  perform public.web_kick_notifier();
  return new;
end $$;
create trigger web_lead_notify after insert on public.web_contact_requests
  for each row execute function public.web_on_lead();

-- Cliente nuevo registrado → admins
create function public.web_on_signup()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.role = 'cliente' then
    perform public.web_enqueue_staff('cliente_nuevo', 'signup:' || new.id,
      jsonb_build_object('name', new.full_name, 'email', new.email, 'company', new.company), true);
    perform public.web_kick_notifier();
  end if;
  return new;
end $$;
create trigger web_signup_notify after insert on public.web_profiles
  for each row execute function public.web_on_signup();

-- Proyecto creado o modificado
create function public.web_on_project()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_payload jsonb := jsonb_build_object('project_id', new.id, 'title', new.title, 'status', new.status);
begin
  if tg_op = 'INSERT' then
    if auth.uid() = new.client_id then
      perform public.web_enqueue_staff('solicitud_proyecto', 'project:' || new.id, v_payload);
    else
      perform public.web_enqueue('proyecto_creado', new.client_id, 'project:' || new.id, v_payload);
    end if;
  else
    if new.status is distinct from old.status then
      perform public.web_enqueue('estado_proyecto', new.client_id,
        'status:' || new.id || ':' || new.status || ':' || extract(epoch from new.updated_at), v_payload);
    end if;
    if new.assigned_to is not null and new.assigned_to is distinct from old.assigned_to then
      perform public.web_enqueue('proyecto_asignado', new.assigned_to,
        'assign:' || new.id || ':' || new.assigned_to || ':' || extract(epoch from new.updated_at), v_payload);
    end if;
  end if;
  perform public.web_kick_notifier();
  return new;
end $$;
create trigger web_project_notify after insert or update on public.web_projects
  for each row execute function public.web_on_project();

-- Novedad o comentario en la bitácora
create function public.web_on_update()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  p public.web_projects;
  v_author_role public.web_role;
  v_payload jsonb;
begin
  if new.internal then return new; end if;
  select * into p from public.web_projects where id = new.project_id;
  select role into v_author_role from public.web_profiles where id = new.author_id;
  v_payload := jsonb_build_object('project_id', p.id, 'title', p.title, 'body', left(new.body, 800));
  if v_author_role = 'cliente' then
    if p.assigned_to is not null then
      perform public.web_enqueue('comentario_cliente', p.assigned_to, 'update:' || new.id, v_payload);
    else
      perform public.web_enqueue_staff('comentario_cliente', 'update:' || new.id, v_payload, true);
    end if;
  else
    perform public.web_enqueue('novedad', p.client_id, 'update:' || new.id, v_payload);
  end if;
  perform public.web_kick_notifier();
  return new;
end $$;
create trigger web_update_notify after insert on public.web_project_updates
  for each row execute function public.web_on_update();

-- Enlace compartido → cliente
create function public.web_on_link()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare p public.web_projects;
begin
  select * into p from public.web_projects where id = new.project_id;
  perform public.web_enqueue('enlace_compartido', p.client_id, 'link:' || new.id,
    jsonb_build_object('project_id', p.id, 'title', p.title, 'link_title', new.title, 'link_url', new.url));
  perform public.web_kick_notifier();
  return new;
end $$;
create trigger web_link_notify after insert on public.web_project_links
  for each row execute function public.web_on_link();

-- ---------- Toma de trabajo para la Edge Function (solo service_role) ----------
create function public.web_claim_notifications(p_limit int default 20)
returns table (id uuid, event text, payload jsonb, attempts int, email text, full_name text, role public.web_role)
language sql security definer set search_path = ''
as $$
  with picked as (
    select n.id from public.web_notifications n
    where (n.status = 'pendiente' or (n.status = 'enviando' and n.claimed_at < now() - interval '10 minutes'))
      and n.attempts < 5
    order by n.created_at
    limit p_limit
    for update skip locked
  )
  update public.web_notifications n
     set status = 'enviando', claimed_at = now(), attempts = n.attempts + 1
    from picked, public.web_profiles pr
   where n.id = picked.id and pr.id = n.recipient_id
  returning n.id, n.event, n.payload, n.attempts, pr.email, pr.full_name, pr.role
$$;

revoke execute on function
  public.web_kick_notifier(), public.web_enqueue(text, uuid, text, jsonb),
  public.web_enqueue_staff(text, text, jsonb, boolean), public.web_claim_notifications(int),
  public.web_on_lead(), public.web_on_signup(), public.web_on_project(), public.web_on_update(), public.web_on_link()
  from public, anon, authenticated;
grant execute on function public.web_claim_notifications(int) to service_role;
