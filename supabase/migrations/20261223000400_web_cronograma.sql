-- ALMN Projects · cronograma por proyecto y porcentaje de avance

-- Avance del proyecto (0–100). Si el proyecto tiene etapas, se calcula solo a partir de ellas;
-- si no, el equipo lo carga a mano. schedule_shared: el cliente ve el cronograma.
alter table public.web_projects
  add column progress smallint not null default 0 check (progress between 0 and 100),
  add column schedule_shared boolean not null default false;

-- El cliente solo puede solicitar proyectos "en cero".
drop policy "proyecto: cliente solicita uno propio" on public.web_projects;
create policy "proyecto: cliente solicita uno propio" on public.web_projects
  for insert to authenticated
  with check (
    client_id = (select auth.uid())
    and status = 'solicitado'
    and assigned_to is null
    and progress = 0
    and not schedule_shared
    and (select public.web_current_role()) = 'cliente'
  );

create type public.web_stage_status as enum ('pendiente', 'en_curso', 'completada');

create table public.web_schedule_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.web_projects (id) on delete cascade,
  title text not null check (char_length(title) between 2 and 160),
  description text not null default '' check (char_length(description) <= 2000),
  start_date date not null,
  end_date date not null,
  status public.web_stage_status not null default 'pendiente',
  position int not null default 0,
  created_by uuid references public.web_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index web_schedule_items_project_idx on public.web_schedule_items (project_id, start_date, position);
create index web_schedule_items_created_by_idx on public.web_schedule_items (created_by);
create trigger web_schedule_items_touch before update on public.web_schedule_items
  for each row execute function public.web_touch_updated_at();

revoke all on public.web_schedule_items from anon, authenticated;
grant select, insert, update, delete on public.web_schedule_items to authenticated;
alter table public.web_schedule_items enable row level security;

create policy "etapa: staff ve todo, cliente si el cronograma está compartido" on public.web_schedule_items
  for select to authenticated
  using (
    (select public.web_is_staff())
    or exists (
      select 1 from public.web_projects p
      where p.id = project_id and p.client_id = (select auth.uid()) and p.schedule_shared
    )
  );
create policy "etapa: staff crea" on public.web_schedule_items
  for insert to authenticated with check ((select public.web_is_staff()));
create policy "etapa: staff edita" on public.web_schedule_items
  for update to authenticated using ((select public.web_is_staff())) with check ((select public.web_is_staff()));
create policy "etapa: staff elimina" on public.web_schedule_items
  for delete to authenticated using ((select public.web_is_staff()));

-- Recalcula el avance: completada = 100, en curso = 50, pendiente = 0 (promedio).
create function public.web_recalc_progress()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_project uuid := coalesce(new.project_id, old.project_id);
begin
  update public.web_projects p
     set progress = s.pct
    from (
      select round(avg(case status when 'completada' then 100 when 'en_curso' then 50 else 0 end))::smallint as pct
      from public.web_schedule_items where project_id = v_project
      having count(*) > 0
    ) s
   where p.id = v_project and p.progress is distinct from s.pct;
  return null;
end $$;
create trigger web_schedule_progress after insert or update or delete on public.web_schedule_items
  for each row execute function public.web_recalc_progress();

-- Aviso al cliente cuando se comparte el cronograma.
create or replace function public.web_on_project()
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
    if new.schedule_shared and not old.schedule_shared then
      perform public.web_enqueue('cronograma_compartido', new.client_id,
        'schedule:' || new.id || ':' || extract(epoch from new.updated_at), v_payload);
    end if;
  end if;
  perform public.web_kick_notifier();
  return new;
end $$;

revoke execute on function public.web_recalc_progress(), public.web_on_project() from public, anon, authenticated;
