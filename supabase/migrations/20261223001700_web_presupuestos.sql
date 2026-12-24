-- ALMN Projects · presupuestos por proyecto con aprobación y firma digital del cliente,
-- y datos de contacto de la empresa para los encabezados de los PDF.
--
-- Ciclo: borrador (el admin lo arma) → enviado (el cliente lo ve) → aprobado (firmado) | rechazado.
-- Un enviado puede volver a borrador; cualquiera que no esté aprobado se puede anular.
-- Firmado queda inmutable: se guarda la firma, el firmante, la fecha, la IP y un hash SHA-256
-- del contenido firmado (código de verificación).

-- ---------- Datos de la empresa (configuración) ----------
alter table public.web_settings drop constraint web_settings_key_check;
alter table public.web_settings add constraint web_settings_key_check check (key = any (array[
  'site_url', 'notify_from', 'payment_info',
  'company_name', 'company_email', 'company_phone', 'company_web', 'company_address', 'company_tax_id'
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
    else true
  end
);

-- Lectura para cualquier usuario con sesión (va en los PDF que ve el cliente).
create function public.web_company_info()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(replace(key, 'company_', ''), value), '{}'::jsonb)
  from public.web_settings where key like 'company\_%'
$$;
revoke execute on function public.web_company_info() from public, anon;
grant execute on function public.web_company_info() to authenticated;

-- ---------- Presupuestos ----------
create type public.web_quote_status as enum ('borrador', 'enviado', 'aprobado', 'rechazado', 'anulado');
create sequence public.web_quote_number_seq;

create table public.web_quotes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.web_projects (id) on delete restrict,
  number integer not null unique default nextval('public.web_quote_number_seq'),
  title text not null check (char_length(title) between 2 and 160),
  intro text not null default '' check (char_length(intro) <= 4000),
  terms text not null default '' check (char_length(terms) <= 6000),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  tax_rate numeric(5,2) not null default 0 check (tax_rate between 0 and 100),
  tax_label text not null default 'IVA' check (char_length(tax_label) between 1 and 30),
  discount numeric(14,2) not null default 0 check (discount >= 0),
  valid_until date,
  status public.web_quote_status not null default 'borrador',
  sent_at timestamptz,
  -- Firma / respuesta del cliente
  signer_name text check (char_length(signer_name) between 3 and 120),
  signer_doc text check (char_length(signer_doc) <= 40),
  signature text check (signature ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' and char_length(signature) <= 400000),
  signed_by uuid references public.web_profiles (id) on delete set null,
  signed_at timestamptz,
  signed_ip text,
  signed_user_agent text check (char_length(signed_user_agent) <= 400),
  content_hash text,
  responded_at timestamptz,
  reject_reason text check (char_length(reject_reason) <= 2000),
  created_by uuid references public.web_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'aprobado' or (signature is not null and signer_name is not null and signed_at is not null and content_hash is not null))
);
alter sequence public.web_quote_number_seq owned by public.web_quotes.number;
create index web_quotes_project_idx on public.web_quotes (project_id);
create index web_quotes_created_by_idx on public.web_quotes (created_by);
create index web_quotes_signed_by_idx on public.web_quotes (signed_by);
create trigger web_quotes_touch before update on public.web_quotes
  for each row execute function public.web_touch_updated_at();

create table public.web_quote_items (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.web_quotes (id) on delete cascade,
  position integer not null default 0,
  description text not null check (char_length(description) between 1 and 600),
  detail text not null default '' check (char_length(detail) <= 2000),
  quantity numeric(12,2) not null default 1 check (quantity > 0),
  unit text not null default '' check (char_length(unit) <= 20),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  created_at timestamptz not null default now()
);
create index web_quote_items_quote_idx on public.web_quote_items (quote_id, position);

-- Contenido canónico que se firma (y su hash).
create function public.web_quote_content(p_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'number', q.number, 'project_id', q.project_id, 'title', q.title, 'intro', q.intro, 'terms', q.terms,
    'currency', q.currency, 'tax_rate', q.tax_rate, 'tax_label', q.tax_label, 'discount', q.discount,
    'valid_until', q.valid_until,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'description', i.description, 'detail', i.detail, 'quantity', i.quantity, 'unit', i.unit,
        'unit_price', i.unit_price) order by i.position, i.created_at)
      from public.web_quote_items i where i.quote_id = q.id), '[]'::jsonb))
  from public.web_quotes q where q.id = p_id
$$;

create function public.web_quote_total(p_id uuid)
returns numeric language sql stable security definer set search_path = ''
as $$
  select round(greatest(coalesce(sum(i.quantity * i.unit_price), 0) - q.discount, 0) * (1 + q.tax_rate / 100), 2)
  from public.web_quotes q left join public.web_quote_items i on i.quote_id = q.id
  where q.id = p_id group by q.id
$$;

-- Reglas de cambio de estado y de inmutabilidad.
create function public.web_quote_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_setting('web.quote_response', true) = 'on' then
    return new; -- firma o rechazo hechos por web_sign_quote / web_reject_quote
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'borrador' then
      raise exception 'Un presupuesto nuevo empieza como borrador.' using errcode = '23514';
    end if;
    new.signature := null; new.signer_name := null; new.signer_doc := null; new.signed_by := null;
    new.signed_at := null; new.signed_ip := null; new.signed_user_agent := null; new.content_hash := null;
    new.responded_at := null; new.reject_reason := null; new.sent_at := null;
    return new;
  end if;

  if old.status in ('aprobado', 'rechazado', 'anulado') then
    if old.status = 'aprobado' and new.status = 'anulado'
       and (to_jsonb(new) - 'status' - 'updated_at') = (to_jsonb(old) - 'status' - 'updated_at') then
      return new;
    end if;
    raise exception 'Este presupuesto ya fue %: no se puede modificar. Duplícalo para hacer una nueva versión.', old.status
      using errcode = '42501';
  end if;

  -- Los datos de firma solo los pone web_sign_quote.
  if (new.signature, new.signer_name, new.signer_doc, new.signed_by, new.signed_at, new.signed_ip,
      new.signed_user_agent, new.content_hash, new.responded_at, new.reject_reason)
     is distinct from (old.signature, old.signer_name, old.signer_doc, old.signed_by, old.signed_at, old.signed_ip,
      old.signed_user_agent, old.content_hash, old.responded_at, old.reject_reason) then
    raise exception 'Los datos de la firma no se pueden editar.' using errcode = '42501';
  end if;

  if old.status = 'enviado' and new.status = 'enviado'
     and (to_jsonb(new) - 'updated_at') <> (to_jsonb(old) - 'updated_at') then
    raise exception 'El presupuesto ya fue enviado: vuélvelo a borrador para editarlo.' using errcode = '42501';
  end if;

  if new.status <> old.status then
    if not ((old.status = 'borrador' and new.status = 'enviado')
         or (old.status = 'enviado' and new.status = 'borrador')
         or (new.status = 'anulado')) then
      raise exception 'Cambio de estado no permitido (% → %).', old.status, new.status using errcode = '23514';
    end if;
    if new.status = 'enviado' then
      if not exists (select 1 from public.web_quote_items where quote_id = new.id) then
        raise exception 'Agrega al menos un ítem antes de enviarlo.' using errcode = '23514';
      end if;
      if new.valid_until is not null and new.valid_until < current_date then
        raise exception 'La fecha de validez ya pasó: actualízala antes de enviarlo.' using errcode = '23514';
      end if;
      new.sent_at := now();
    end if;
  end if;
  return new;
end $$;
create trigger web_quotes_guard before insert or update on public.web_quotes
  for each row execute function public.web_quote_guard();

-- Los ítems solo cambian mientras el presupuesto es borrador.
create function public.web_quote_item_guard()
returns trigger language plpgsql set search_path = ''
as $$
declare v_status public.web_quote_status;
begin
  select status into v_status from public.web_quotes
   where id = case when tg_op = 'DELETE' then old.quote_id else new.quote_id end;
  if v_status is not null and v_status <> 'borrador' then
    raise exception 'Solo se pueden cambiar los ítems de un presupuesto en borrador.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.quote_id <> old.quote_id then
    raise exception 'Un ítem no se puede mover a otro presupuesto.' using errcode = '23514';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger web_quote_items_guard before insert or update or delete on public.web_quote_items
  for each row execute function public.web_quote_item_guard();

-- ---------- Acceso ----------
revoke all on public.web_quotes, public.web_quote_items from anon, authenticated;
grant select, insert, update, delete on public.web_quotes, public.web_quote_items to authenticated;
alter table public.web_quotes enable row level security;
alter table public.web_quote_items enable row level security;

create policy "presupuesto: admin gestiona" on public.web_quotes
  for all to authenticated
  using ((select public.web_current_role()) = 'admin')
  with check ((select public.web_current_role()) = 'admin');
create policy "presupuesto: cliente ve los enviados" on public.web_quotes
  for select to authenticated
  using (status <> 'borrador' and exists (
    select 1 from public.web_projects p where p.id = project_id and p.client_id = (select auth.uid())));

create policy "item: admin gestiona" on public.web_quote_items
  for all to authenticated
  using ((select public.web_current_role()) = 'admin')
  with check ((select public.web_current_role()) = 'admin');
create policy "item: cliente ve los enviados" on public.web_quote_items
  for select to authenticated
  using (exists (
    select 1 from public.web_quotes q join public.web_projects p on p.id = q.project_id
    where q.id = quote_id and q.status <> 'borrador' and p.client_id = (select auth.uid())));

-- Borrar solo borradores (lo demás se anula, para no perder el historial).
create policy "presupuesto: solo se borran borradores" on public.web_quotes
  as restrictive for delete to authenticated using (status = 'borrador');

-- ---------- Firma y rechazo (cliente) ----------
create function public.web_sign_quote(p_id uuid, p_name text, p_doc text, p_signature text, p_user_agent text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  q public.web_quotes;
  p public.web_projects;
  v_hash text;
  v_ip text;
  v_headers json;
begin
  select * into q from public.web_quotes where id = p_id for update;
  select * into p from public.web_projects where id = q.project_id;
  if q.id is null or p.client_id is distinct from auth.uid() then
    raise exception 'No encontramos ese presupuesto.' using errcode = 'P0002';
  end if;
  if q.status <> 'enviado' then
    raise exception 'Este presupuesto no está pendiente de aprobación.' using errcode = '23514';
  end if;
  if q.valid_until is not null and q.valid_until < current_date then
    raise exception 'El presupuesto venció el %. Pídele al equipo una versión actualizada.', to_char(q.valid_until, 'DD/MM/YYYY')
      using errcode = '23514';
  end if;
  p_name := btrim(coalesce(p_name, ''));
  if char_length(p_name) < 3 then
    raise exception 'Escribe tu nombre completo.' using errcode = '23514';
  end if;
  if p_signature is null or p_signature !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' or char_length(p_signature) < 1500 then
    raise exception 'Dibuja tu firma antes de aprobar.' using errcode = '23514';
  end if;

  v_hash := encode(extensions.digest(public.web_quote_content(q.id)::text, 'sha256'), 'hex');
  begin
    v_headers := current_setting('request.headers', true)::json;
    v_ip := btrim(split_part(coalesce(v_headers->>'x-forwarded-for', v_headers->>'cf-connecting-ip', ''), ',', 1));
  exception when others then v_ip := null;
  end;

  perform set_config('web.quote_response', 'on', true);
  update public.web_quotes set
    status = 'aprobado', signer_name = p_name, signer_doc = nullif(btrim(coalesce(p_doc, '')), ''),
    signature = p_signature, signed_by = auth.uid(), signed_at = now(), responded_at = now(),
    signed_ip = nullif(v_ip, ''), signed_user_agent = left(coalesce(p_user_agent, ''), 400), content_hash = v_hash
  where id = q.id;
  perform set_config('web.quote_response', 'off', true);

  perform public.web_enqueue_staff('presupuesto_firmado', 'quote-signed:' || q.id,
    jsonb_build_object('project_id', p.id, 'title', p.title, 'quote_title', q.title, 'number', q.number,
      'signer', p_name, 'total', public.web_quote_total(q.id)::text, 'currency', q.currency), true);
  perform public.web_kick_notifier();
  return jsonb_build_object('content_hash', v_hash, 'signed_at', now());
end $$;

create function public.web_reject_quote(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  q public.web_quotes;
  p public.web_projects;
begin
  select * into q from public.web_quotes where id = p_id for update;
  select * into p from public.web_projects where id = q.project_id;
  if q.id is null or p.client_id is distinct from auth.uid() then
    raise exception 'No encontramos ese presupuesto.' using errcode = 'P0002';
  end if;
  if q.status <> 'enviado' then
    raise exception 'Este presupuesto no está pendiente de aprobación.' using errcode = '23514';
  end if;
  perform set_config('web.quote_response', 'on', true);
  update public.web_quotes set status = 'rechazado', responded_at = now(),
    reject_reason = left(btrim(coalesce(p_reason, '')), 2000)
  where id = q.id;
  perform set_config('web.quote_response', 'off', true);
  perform public.web_enqueue_staff('presupuesto_rechazado', 'quote-rejected:' || q.id,
    jsonb_build_object('project_id', p.id, 'title', p.title, 'quote_title', q.title, 'number', q.number,
      'reason', left(btrim(coalesce(p_reason, '')), 600)), true);
  perform public.web_kick_notifier();
end $$;

-- Código de verificación: recalcula el hash del contenido actual y lo compara con el firmado.
create function public.web_verify_quote(p_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select q.content_hash = encode(extensions.digest(public.web_quote_content(q.id)::text, 'sha256'), 'hex')
  from public.web_quotes q join public.web_projects p on p.id = q.project_id
  where q.id = p_id and q.content_hash is not null
    and ((select public.web_current_role()) = 'admin' or p.client_id = auth.uid())
$$;

revoke execute on function public.web_quote_content(uuid), public.web_quote_total(uuid),
  public.web_quote_guard(), public.web_quote_item_guard() from public, anon, authenticated;
revoke execute on function public.web_sign_quote(uuid, text, text, text, text), public.web_reject_quote(uuid, text),
  public.web_verify_quote(uuid) from public, anon;
grant execute on function public.web_sign_quote(uuid, text, text, text, text), public.web_reject_quote(uuid, text),
  public.web_verify_quote(uuid) to authenticated;

-- ---------- Aviso al cliente cuando se le envía ----------
create or replace function public.web_notify_shared(p_kind text, p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  p public.web_projects;
  c public.web_profiles;
  v_event text;
  v_payload jsonb;
begin
  if not public.web_is_staff() then
    raise exception 'Solo el equipo puede avisar al cliente.' using errcode = '42501';
  end if;

  if p_kind = 'documento' then
    select pr.* into p from public.web_project_documents d join public.web_projects pr on pr.id = d.project_id
     where d.id = p_id and d.shared;
    v_event := 'documento_compartido';
    v_payload := jsonb_build_object('doc_title', (select title from public.web_project_documents where id = p_id));
  elsif p_kind = 'enlace' then
    select pr.* into p from public.web_project_links l join public.web_projects pr on pr.id = l.project_id where l.id = p_id;
    v_event := 'enlace_compartido';
    v_payload := jsonb_build_object('link_title', (select title from public.web_project_links where id = p_id));
  elsif p_kind = 'cronograma' then
    select * into p from public.web_projects where id = p_id and schedule_shared;
    v_event := 'cronograma_compartido';
    v_payload := '{}'::jsonb;
  elsif p_kind = 'presupuesto' then
    select pr.* into p from public.web_quotes q join public.web_projects pr on pr.id = q.project_id
     where q.id = p_id and q.status = 'enviado';
    v_event := 'presupuesto_enviado';
    v_payload := (select jsonb_build_object('quote_id', q.id, 'quote_title', q.title, 'number', q.number,
        'total', public.web_quote_total(q.id)::text, 'currency', q.currency,
        'valid_until', coalesce(to_char(q.valid_until, 'DD/MM/YYYY'), ''))
      from public.web_quotes q where q.id = p_id);
  else
    raise exception 'Tipo desconocido: %', p_kind using errcode = '22023';
  end if;

  if p.id is null then
    raise exception 'Primero compártelo con el cliente.' using errcode = 'P0002';
  end if;
  select * into c from public.web_profiles where id = p.client_id;
  if c.id is null or not c.active then
    raise exception 'El proyecto no tiene un cliente activo.' using errcode = 'P0002';
  end if;
  if not c.notify_email then
    raise exception 'El cliente desactivó los avisos por email en su portal.' using errcode = 'P0001';
  end if;

  perform public.web_enqueue(v_event, c.id,
    'manual:' || p_kind || ':' || p_id || ':' || extract(epoch from clock_timestamp())::text,
    v_payload || jsonb_build_object('project_id', p.id, 'title', p.title));
  perform public.web_kick_notifier();
end $$;
