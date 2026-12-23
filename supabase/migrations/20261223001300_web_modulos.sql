-- ALMN Projects · módulos (fases) para proyectos grandes.
-- Un proyecto (ej. un ERP) se divide en módulos en orden (Presupuesto → Compras → Ventas).
-- Cada módulo agrupa etapas del cronograma y tiene su estado. Al completarse un módulo,
-- el siguiente pendiente pasa a "en curso" y se avisa al cliente.
-- Los proyectos sin módulos siguen funcionando igual.

create type public.web_phase_status as enum ('pendiente', 'en_curso', 'completado');

create table public.web_project_phases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.web_projects (id) on delete cascade,
  title text not null check (char_length(title) between 2 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  position int not null default 0,
  status public.web_phase_status not null default 'pendiente',
  started_on date,
  completed_on date,
  created_by uuid references public.web_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index web_project_phases_project_idx on public.web_project_phases (project_id, position);
create index web_project_phases_created_by_idx on public.web_project_phases (created_by);
create trigger web_project_phases_touch before update on public.web_project_phases
  for each row execute function public.web_touch_updated_at();

-- Etapas: módulo al que pertenecen (opcional). Si se borra el módulo, las etapas quedan sin módulo.
alter table public.web_schedule_items
  add column phase_id uuid references public.web_project_phases (id) on delete set null;
create index web_schedule_items_phase_idx on public.web_schedule_items (phase_id);

-- La etapa y su módulo deben ser del mismo proyecto.
create function public.web_check_stage_phase()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.phase_id is not null and not exists (
    select 1 from public.web_project_phases f where f.id = new.phase_id and f.project_id = new.project_id
  ) then
    raise exception 'El módulo no pertenece a este proyecto';
  end if;
  return new;
end $$;
create trigger web_schedule_items_phase_check before insert or update of phase_id, project_id on public.web_schedule_items
  for each row execute function public.web_check_stage_phase();

revoke all on public.web_project_phases from anon, authenticated;
grant select, insert, update, delete on public.web_project_phases to authenticated;
alter table public.web_project_phases enable row level security;

create policy "modulo: staff ve todo, cliente si el cronograma está compartido" on public.web_project_phases
  for select to authenticated
  using (
    (select public.web_is_staff())
    or exists (
      select 1 from public.web_projects p
      where p.id = project_id and p.client_id = (select auth.uid()) and p.schedule_shared
    )
  );
create policy "modulo: staff crea" on public.web_project_phases
  for insert to authenticated with check ((select public.web_is_staff()));
create policy "modulo: staff edita" on public.web_project_phases
  for update to authenticated using ((select public.web_is_staff())) with check ((select public.web_is_staff()));
create policy "modulo: staff elimina" on public.web_project_phases
  for delete to authenticated using ((select public.web_is_staff()));

-- Fechas del módulo y paso al siguiente al completarse.
create function public.web_phase_dates()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'en_curso' and new.started_on is null then
    new.started_on := current_date;
  end if;
  if new.status = 'completado' then
    new.started_on := coalesce(new.started_on, current_date);
    new.completed_on := coalesce(new.completed_on, current_date);
  else
    new.completed_on := null;
  end if;
  return new;
end $$;
create trigger web_project_phases_dates before insert or update of status on public.web_project_phases
  for each row execute function public.web_phase_dates();

create function public.web_on_phase_completed()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_next public.web_project_phases;
  v_project public.web_projects;
begin
  if new.status <> 'completado' or old.status = 'completado' then
    return null;
  end if;
  -- Las etapas que quedaban abiertas del módulo se dan por completadas.
  update public.web_schedule_items set status = 'completada'
   where phase_id = new.id and status <> 'completada';
  -- Arranca el siguiente módulo pendiente.
  select * into v_next from public.web_project_phases
   where project_id = new.project_id and status = 'pendiente'
     and (position, created_at) > (new.position, new.created_at)
   order by position, created_at
   limit 1;
  if found then
    update public.web_project_phases set status = 'en_curso' where id = v_next.id;
  end if;
  -- Aviso al cliente, si ve el cronograma.
  select * into v_project from public.web_projects where id = new.project_id;
  if v_project.schedule_shared then
    perform public.web_enqueue('modulo_completado', v_project.client_id, 'phase:' || new.id || ':' || extract(epoch from now()),
      jsonb_build_object('project_id', v_project.id, 'title', v_project.title,
        'phase_title', new.title, 'next_title', coalesce(v_next.title, '')));
    perform public.web_kick_notifier();
  end if;
  return null;
end $$;
create trigger web_project_phases_completed after update of status on public.web_project_phases
  for each row execute function public.web_on_phase_completed();

-- El estado del módulo sigue a sus etapas: todas completadas → módulo completado (y arranca el siguiente);
-- alguna en curso o completada → módulo en curso.
create function public.web_sync_phase_from_stages()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_phase uuid;
  v_total int;
  v_done int;
  v_started int;
begin
  foreach v_phase in array array_remove(array[
      case when tg_op <> 'INSERT' then old.phase_id end,
      case when tg_op <> 'DELETE' then new.phase_id end], null)
  loop
    select count(*), count(*) filter (where status = 'completada'), count(*) filter (where status <> 'pendiente')
      into v_total, v_done, v_started
      from public.web_schedule_items where phase_id = v_phase;
    if v_total > 0 and v_done = v_total then
      update public.web_project_phases set status = 'completado' where id = v_phase and status <> 'completado';
    elsif v_started > 0 then
      update public.web_project_phases set status = 'en_curso' where id = v_phase and status <> 'en_curso';
    end if;
  end loop;
  return null;
end $$;
create trigger web_schedule_items_phase_sync after insert or update of status, phase_id or delete on public.web_schedule_items
  for each row execute function public.web_sync_phase_from_stages();

revoke execute on function public.web_check_stage_phase(), public.web_phase_dates(),
  public.web_on_phase_completed(), public.web_sync_phase_from_stages() from public, anon, authenticated;
