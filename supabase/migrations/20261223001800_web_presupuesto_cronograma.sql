-- ALMN Projects · cronograma propuesto dentro del presupuesto.
-- El cliente lo ve (Gantt) antes de firmar y forma parte del contenido firmado (hash).
-- Al firmar se replica en el cronograma del proyecto: crea los módulos que falten (por nombre) y sus etapas.
-- Si se firma después del inicio previsto, todas las fechas se corren para empezar el día de la firma.

create table public.web_quote_stages (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.web_quotes (id) on delete cascade,
  position integer not null default 0,
  phase_title text not null default '' check (char_length(phase_title) <= 120),
  title text not null check (char_length(title) between 2 and 160),
  detail text not null default '' check (char_length(detail) <= 2000),
  start_date date,
  end_date date,
  created_at timestamptz not null default now(),
  check (end_date is null or start_date is not null),
  check (end_date is null or end_date >= start_date)
);
create index web_quote_stages_quote_idx on public.web_quote_stages (quote_id, position);

alter table public.web_quotes add column schedule_applied_at timestamptz;

-- Mismo bloqueo que los ítems: solo se cambian en borrador.
create trigger web_quote_stages_guard before insert or update or delete on public.web_quote_stages
  for each row execute function public.web_quote_item_guard();

revoke all on public.web_quote_stages from anon, authenticated;
grant select, insert, update, delete on public.web_quote_stages to authenticated;
alter table public.web_quote_stages enable row level security;
create policy "etapa propuesta: admin gestiona" on public.web_quote_stages
  for all to authenticated
  using ((select public.web_current_role()) = 'admin')
  with check ((select public.web_current_role()) = 'admin');
create policy "etapa propuesta: cliente ve las enviadas" on public.web_quote_stages
  for select to authenticated
  using (exists (
    select 1 from public.web_quotes q join public.web_projects p on p.id = q.project_id
    where q.id = quote_id and q.status <> 'borrador' and p.client_id = (select auth.uid())));

-- El contenido firmado incluye el cronograma propuesto.
create or replace function public.web_quote_content(p_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'number', q.number, 'project_id', q.project_id, 'title', q.title, 'intro', q.intro, 'terms', q.terms,
    'currency', q.currency, 'tax_rate', q.tax_rate, 'tax_label', q.tax_label, 'discount', q.discount,
    'valid_until', q.valid_until,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'description', i.description, 'detail', i.detail, 'quantity', i.quantity, 'unit', i.unit,
        'unit_price', i.unit_price) order by i.position, i.created_at)
      from public.web_quote_items i where i.quote_id = q.id), '[]'::jsonb),
    'schedule', coalesce((select jsonb_agg(jsonb_build_object(
        'module', s.phase_title, 'title', s.title, 'detail', s.detail,
        'start', s.start_date, 'end', s.end_date) order by s.position, s.created_at)
      from public.web_quote_stages s where s.quote_id = q.id), '[]'::jsonb))
  from public.web_quotes q where q.id = p_id
$$;
revoke execute on function public.web_quote_content(uuid) from public, anon, authenticated;

-- Replica el cronograma propuesto en el del proyecto. Devuelve cuántas etapas creó.
create function public.web_apply_quote_schedule(p_id uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  q public.web_quotes;
  s record;
  v_shift integer;
  v_phase uuid;
  v_pos integer;
  v_item_pos integer;
  v_count integer := 0;
begin
  select * into q from public.web_quotes where id = p_id;
  if q.id is null or q.schedule_applied_at is not null then return 0; end if;
  if not exists (select 1 from public.web_quote_stages where quote_id = q.id) then return 0; end if;

  select greatest(0, current_date - min(start_date)) into v_shift
    from public.web_quote_stages where quote_id = q.id and start_date is not null;
  v_shift := coalesce(v_shift, 0);
  select coalesce(max(position), -1) into v_pos from public.web_project_phases where project_id = q.project_id;
  select coalesce(max(position), -1) into v_item_pos from public.web_schedule_items where project_id = q.project_id;

  for s in select * from public.web_quote_stages where quote_id = q.id order by position, created_at loop
    v_phase := null;
    if btrim(s.phase_title) <> '' then
      select id into v_phase from public.web_project_phases
       where project_id = q.project_id and lower(btrim(title)) = lower(btrim(s.phase_title))
       order by position limit 1;
      if v_phase is null then
        v_pos := v_pos + 1;
        insert into public.web_project_phases (project_id, title, position, created_by)
        values (q.project_id, btrim(s.phase_title), v_pos, q.created_by)
        returning id into v_phase;
      end if;
    end if;
    -- No duplica una etapa que ya existe con el mismo nombre en el mismo módulo.
    if not exists (select 1 from public.web_schedule_items
                    where project_id = q.project_id and parent_id is null
                      and phase_id is not distinct from v_phase and lower(btrim(title)) = lower(btrim(s.title))) then
      v_item_pos := v_item_pos + 1;
      insert into public.web_schedule_items (project_id, phase_id, title, description, start_date, end_date, position, created_by)
      values (q.project_id, v_phase, btrim(s.title), s.detail,
              s.start_date + v_shift, s.end_date + v_shift, v_item_pos, q.created_by);
      v_count := v_count + 1;
    end if;
  end loop;

  perform set_config('web.quote_response', 'on', true);
  update public.web_quotes set schedule_applied_at = now() where id = q.id;
  perform set_config('web.quote_response', 'off', true);
  -- El cliente aprobó este cronograma: queda compartido con él.
  update public.web_projects set schedule_shared = true where id = q.project_id and not schedule_shared;
  return v_count;
end $$;
revoke execute on function public.web_apply_quote_schedule(uuid) from public, anon, authenticated;

-- La firma ahora también replica el cronograma.
create or replace function public.web_sign_quote(p_id uuid, p_name text, p_doc text, p_signature text, p_user_agent text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  q public.web_quotes;
  p public.web_projects;
  v_hash text;
  v_ip text;
  v_headers json;
  v_stages integer;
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

  v_stages := public.web_apply_quote_schedule(q.id);

  perform public.web_enqueue_staff('presupuesto_firmado', 'quote-signed:' || q.id,
    jsonb_build_object('project_id', p.id, 'title', p.title, 'quote_title', q.title, 'number', q.number,
      'signer', p_name, 'total', public.web_quote_total(q.id)::text, 'currency', q.currency,
      'stages', v_stages::text), true);
  perform public.web_kick_notifier();
  return jsonb_build_object('content_hash', v_hash, 'signed_at', now(), 'stages', v_stages);
end $$;
revoke execute on function public.web_sign_quote(uuid, text, text, text, text) from public, anon;
grant execute on function public.web_sign_quote(uuid, text, text, text, text) to authenticated;
