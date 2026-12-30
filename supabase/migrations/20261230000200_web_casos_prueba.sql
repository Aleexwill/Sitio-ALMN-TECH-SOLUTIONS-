-- ALMN Projects · casos de prueba que ejecuta el cliente (pruebas de aceptación).
--
-- Ciclo de un caso:
--   borrador (el equipo lo arma) → pendiente (el cliente lo ve y lo ejecuta)
--   → aprobado | fallido | bloqueado (lo registra el cliente, con comentario y capturas)
--   fallido / bloqueado → el equipo lo corrige → pendiente de nuevo (intento siguiente).
--   Un aprobado se puede reabrir para volver a probarlo.
-- Cada resultado y cada corrección quedan en web_test_runs (historial por intento).

create table public.web_test_cases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.web_projects (id) on delete cascade,
  phase_id uuid references public.web_project_phases (id) on delete set null,
  number integer not null,
  title text not null check (char_length(btrim(title)) between 3 and 200),
  preconditions text not null default '' check (char_length(preconditions) <= 2000),
  steps text[] not null check (cardinality(steps) between 1 and 30),
  expected text not null check (char_length(btrim(expected)) between 3 and 2000),
  priority text not null default 'media' check (priority in ('alta', 'media', 'baja')),
  due_date date,
  status text not null default 'borrador'
    check (status in ('borrador', 'pendiente', 'aprobado', 'fallido', 'bloqueado')),
  round integer not null default 1 check (round >= 1),
  position integer not null default 0,
  sent_at timestamptz,
  last_result_at timestamptz,
  created_by uuid references public.web_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, number)
);
create index web_test_cases_project_idx on public.web_test_cases (project_id, position, number);
create index web_test_cases_phase_idx on public.web_test_cases (phase_id);
create index web_test_cases_created_by_idx on public.web_test_cases (created_by);

create table public.web_test_runs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.web_test_cases (id) on delete cascade,
  round integer not null,
  result text not null check (result in ('aprobado', 'fallido', 'bloqueado', 'corregido', 'reabierto')),
  comment text not null default '' check (char_length(comment) <= 4000),
  -- Rutas de las capturas en el bucket web-pruebas: <project_id>/<case_id>/<archivo>
  evidence text[] not null default '{}' check (cardinality(evidence) <= 6),
  author_id uuid references public.web_profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index web_test_runs_case_idx on public.web_test_runs (case_id, created_at);
create index web_test_runs_author_idx on public.web_test_runs (author_id);

-- Número correlativo por proyecto (CP-001, CP-002…).
create function public.web_test_case_number()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.number is null then
    select coalesce(max(number), 0) + 1 into new.number from public.web_test_cases where project_id = new.project_id;
  end if;
  return new;
end $$;
create trigger web_test_cases_number before insert on public.web_test_cases
  for each row execute function public.web_test_case_number();
create trigger web_test_cases_touch before update on public.web_test_cases
  for each row execute function public.web_touch_updated_at();

-- Reglas: el módulo debe ser del mismo proyecto; el estado solo cambia por las funciones de abajo,
-- salvo enviar (borrador → pendiente) y retirar (pendiente → borrador) un caso que no tiene resultados.
create function public.web_test_case_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.phase_id is not null and not exists (
    select 1 from public.web_project_phases f where f.id = new.phase_id and f.project_id = new.project_id) then
    raise exception 'El módulo no pertenece a este proyecto.' using errcode = '23514';
  end if;
  if current_setting('web.test_action', true) = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'borrador';
    new.round := 1;
    new.sent_at := null;
    new.last_result_at := null;
    return new;
  end if;
  if new.project_id <> old.project_id then
    raise exception 'Un caso no se puede mover a otro proyecto.' using errcode = '42501';
  end if;
  if new.round <> old.round or new.last_result_at is distinct from old.last_result_at then
    raise exception 'El intento y los resultados no se editan a mano.' using errcode = '42501';
  end if;
  if new.status <> old.status then
    if old.status = 'borrador' and new.status = 'pendiente' then
      new.sent_at := now();
    elsif old.status = 'pendiente' and new.status = 'borrador'
          and not exists (select 1 from public.web_test_runs r where r.case_id = old.id) then
      new.sent_at := null;
    else
      raise exception 'Ese cambio de estado no está permitido.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger web_test_cases_guard before insert or update on public.web_test_cases
  for each row execute function public.web_test_case_guard();

-- ---------- Permisos ----------
revoke all on public.web_test_cases, public.web_test_runs from anon, authenticated;
grant select, insert, update, delete on public.web_test_cases to authenticated;
grant select on public.web_test_runs to authenticated;
alter table public.web_test_cases enable row level security;
alter table public.web_test_runs enable row level security;

create policy "caso: equipo gestiona" on public.web_test_cases
  for all to authenticated
  using ((select public.web_is_staff()))
  with check ((select public.web_is_staff()));
create policy "caso: cliente ve los enviados" on public.web_test_cases
  for select to authenticated
  using (status <> 'borrador' and exists (
    select 1 from public.web_projects p where p.id = project_id and p.client_id = (select auth.uid())));

create policy "intento: equipo ve" on public.web_test_runs
  for select to authenticated using ((select public.web_is_staff()));
create policy "intento: cliente ve los suyos" on public.web_test_runs
  for select to authenticated
  using (exists (
    select 1 from public.web_test_cases c join public.web_projects p on p.id = c.project_id
    where c.id = case_id and c.status <> 'borrador' and p.client_id = (select auth.uid())));

-- ---------- Capturas (bucket privado, imágenes de hasta 5 MB) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('web-pruebas', 'web-pruebas', false, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Ruta: <project_id>/<case_id>/<archivo>. El cliente sube solo a casos pendientes de sus proyectos.
create policy "web-pruebas: equipo y cliente suben" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'web-pruebas'
    and exists (
      select 1 from public.web_test_cases c join public.web_projects p on p.id = c.project_id
      where c.project_id::text = (storage.foldername(name))[1]
        and c.id::text = (storage.foldername(name))[2]
        and ((select public.web_is_staff()) or (p.client_id = (select auth.uid()) and c.status = 'pendiente'))
    )
  );
create policy "web-pruebas: equipo y cliente leen" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'web-pruebas'
    and (
      (select public.web_is_staff())
      or exists (
        select 1 from public.web_projects p
        where p.id::text = (storage.foldername(name))[1] and p.client_id = (select auth.uid())
      )
    )
  );
create policy "web-pruebas: equipo o autor eliminan" on storage.objects
  for delete to authenticated
  using (bucket_id = 'web-pruebas' and ((select public.web_is_staff()) or owner_id = (select auth.uid())::text));

-- ---------- Acciones ----------
-- El cliente registra el resultado de un caso pendiente.
create function public.web_record_test_result(p_case uuid, p_result text, p_comment text, p_evidence text[])
returns void language plpgsql security definer set search_path = ''
as $$
declare
  c public.web_test_cases;
  p public.web_projects;
  v_run uuid;
  v_comment text := btrim(coalesce(p_comment, ''));
  v_evidence text[] := coalesce(p_evidence, '{}');
  v_path text;
begin
  select * into c from public.web_test_cases where id = p_case for update;
  select * into p from public.web_projects where id = c.project_id;
  if c.id is null or p.client_id is distinct from auth.uid() then
    raise exception 'No encontramos ese caso de prueba.' using errcode = '42501';
  end if;
  if c.status <> 'pendiente' then
    raise exception 'Este caso ya tiene un resultado registrado.' using errcode = 'P0001';
  end if;
  if p_result not in ('aprobado', 'fallido', 'bloqueado') then
    raise exception 'Resultado no válido.' using errcode = '22023';
  end if;
  if p_result <> 'aprobado' and char_length(v_comment) < 5 then
    raise exception 'Cuéntanos qué pasó (al menos 5 caracteres).' using errcode = '22023';
  end if;
  if char_length(v_comment) > 4000 or cardinality(v_evidence) > 6 then
    raise exception 'El comentario o las capturas superan el máximo.' using errcode = '22023';
  end if;
  foreach v_path in array v_evidence loop
    if v_path not like c.project_id::text || '/' || c.id::text || '/%' then
      raise exception 'Captura no válida.' using errcode = '22023';
    end if;
  end loop;

  insert into public.web_test_runs (case_id, round, result, comment, evidence, author_id)
  values (c.id, c.round, p_result, v_comment, v_evidence, auth.uid())
  returning id into v_run;

  perform set_config('web.test_action', 'on', true);
  update public.web_test_cases set status = p_result, last_result_at = now() where id = c.id;
  perform set_config('web.test_action', 'off', true);

  if p_result in ('fallido', 'bloqueado') then
    perform public.web_enqueue_staff('prueba_fallida', 'prueba:' || v_run,
      jsonb_build_object('project_id', p.id, 'title', p.title, 'case_title', c.title,
        'number', 'CP-' || lpad(c.number::text, 3, '0'), 'result', p_result, 'comment', v_comment,
        'round', c.round::text));
    perform public.web_kick_notifier();
  end if;
end $$;

-- El equipo corrige un caso fallido/bloqueado (o reabre uno aprobado) y vuelve al cliente.
create function public.web_retest_test_case(p_case uuid, p_comment text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  c public.web_test_cases;
  v_comment text := btrim(coalesce(p_comment, ''));
begin
  if not public.web_is_staff() then
    raise exception 'Solo el equipo puede devolver un caso a prueba.' using errcode = '42501';
  end if;
  select * into c from public.web_test_cases where id = p_case for update;
  if c.id is null then
    raise exception 'No encontramos ese caso de prueba.' using errcode = 'P0002';
  end if;
  if c.status not in ('fallido', 'bloqueado', 'aprobado') then
    raise exception 'Solo se devuelven a prueba casos con resultado.' using errcode = 'P0001';
  end if;
  if char_length(v_comment) > 4000 then
    raise exception 'El comentario es demasiado largo.' using errcode = '22023';
  end if;

  insert into public.web_test_runs (case_id, round, result, comment, author_id)
  values (c.id, c.round, case when c.status = 'aprobado' then 'reabierto' else 'corregido' end, v_comment, auth.uid());

  perform set_config('web.test_action', 'on', true);
  update public.web_test_cases set status = 'pendiente', round = c.round + 1 where id = c.id;
  perform set_config('web.test_action', 'off', true);
end $$;

-- Envía al cliente todos los borradores del proyecto. Devuelve cuántos se enviaron.
create function public.web_send_test_cases(p_project uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare n integer;
begin
  if not public.web_is_staff() then
    raise exception 'Solo el equipo puede enviar casos de prueba.' using errcode = '42501';
  end if;
  update public.web_test_cases set status = 'pendiente' where project_id = p_project and status = 'borrador';
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.web_test_case_number(), public.web_test_case_guard() from public, anon, authenticated;
revoke execute on function public.web_record_test_result(uuid, text, text, text[]), public.web_retest_test_case(uuid, text),
  public.web_send_test_cases(uuid) from public, anon;
grant execute on function public.web_record_test_result(uuid, text, text, text[]), public.web_retest_test_case(uuid, text),
  public.web_send_test_cases(uuid) to authenticated;

-- ---------- Aviso al cliente: casos pendientes de prueba ----------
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
  elsif p_kind = 'pruebas' then
    select pr.* into p from public.web_projects pr
     where pr.id = p_id and exists (select 1 from public.web_test_cases t where t.project_id = pr.id and t.status = 'pendiente');
    v_event := 'pruebas_pendientes';
    v_payload := jsonb_build_object('count',
      (select count(*) from public.web_test_cases t where t.project_id = p_id and t.status = 'pendiente')::text);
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
