-- ALMN Projects · etapas sin fecha y sub-etapas (desglose).
-- 1) Las etapas pueden cargarse sin fechas (listado); el Gantt muestra solo las que tienen fecha.
-- 2) Una etapa puede desglosarse en sub-etapas (un nivel). La etapa principal toma su estado de ellas
--    y el avance del proyecto se calcula con las etapas "hoja" (las que no tienen sub-etapas).

alter table public.web_schedule_items
  alter column start_date drop not null,
  alter column end_date drop not null,
  add constraint web_schedule_items_end_needs_start check (end_date is null or start_date is not null),
  add column parent_id uuid references public.web_schedule_items (id) on delete cascade;
create index web_schedule_items_parent_idx on public.web_schedule_items (parent_id);

-- La sub-etapa es del mismo proyecto que su etapa principal, hereda su módulo y no tiene a su vez sub-etapas.
create function public.web_check_stage_parent()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_parent public.web_schedule_items;
begin
  if new.parent_id is null then
    return new;
  end if;
  if new.parent_id = new.id then
    raise exception 'Una etapa no puede ser sub-etapa de sí misma';
  end if;
  select * into v_parent from public.web_schedule_items where id = new.parent_id;
  if not found or v_parent.project_id <> new.project_id then
    raise exception 'La etapa principal no pertenece a este proyecto';
  end if;
  if v_parent.parent_id is not null then
    raise exception 'Solo se permite un nivel de sub-etapas';
  end if;
  if exists (select 1 from public.web_schedule_items c where c.parent_id = new.id) then
    raise exception 'Una etapa con sub-etapas no puede ser sub-etapa de otra';
  end if;
  new.phase_id := v_parent.phase_id;
  return new;
end $$;
create trigger web_schedule_items_parent_check before insert or update of parent_id, phase_id, project_id
  on public.web_schedule_items
  for each row execute function public.web_check_stage_parent();

-- Si la etapa principal cambia de módulo, sus sub-etapas la acompañan.
create function public.web_stage_children_follow()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.phase_id is distinct from old.phase_id then
    update public.web_schedule_items set phase_id = new.phase_id
     where parent_id = new.id and phase_id is distinct from new.phase_id;
  end if;
  return null;
end $$;
create trigger web_schedule_items_children_follow after update of phase_id on public.web_schedule_items
  for each row execute function public.web_stage_children_follow();

-- Estado de la etapa principal según sus sub-etapas.
create function public.web_sync_parent_stage()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_parent uuid;
  v_total int;
  v_done int;
  v_started int;
  v_status public.web_stage_status;
begin
  foreach v_parent in array array_remove(array[
      case when tg_op <> 'INSERT' then old.parent_id end,
      case when tg_op <> 'DELETE' then new.parent_id end], null)
  loop
    select count(*), count(*) filter (where status = 'completada'), count(*) filter (where status <> 'pendiente')
      into v_total, v_done, v_started
      from public.web_schedule_items where parent_id = v_parent;
    if v_total = 0 then
      continue;
    end if;
    v_status := case when v_done = v_total then 'completada'
                     when v_started > 0 then 'en_curso'
                     else 'pendiente' end;
    update public.web_schedule_items set status = v_status where id = v_parent and status <> v_status;
  end loop;
  return null;
end $$;
create trigger web_schedule_items_parent_sync after insert or update of status, parent_id or delete
  on public.web_schedule_items
  for each row execute function public.web_sync_parent_stage();

-- Avance del proyecto: solo etapas "hoja", para no contar dos veces una etapa desglosada.
create or replace function public.web_recalc_progress()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_project uuid := coalesce(new.project_id, old.project_id);
begin
  update public.web_projects p
     set progress = s.pct
    from (
      select round(avg(case i.status when 'completada' then 100 when 'en_curso' then 50 else 0 end))::smallint as pct
      from public.web_schedule_items i
      where i.project_id = v_project
        and not exists (select 1 from public.web_schedule_items c where c.parent_id = i.id)
      having count(*) > 0
    ) s
   where p.id = v_project and p.progress is distinct from s.pct;
  return null;
end $$;

revoke execute on function public.web_check_stage_parent(), public.web_stage_children_follow(),
  public.web_sync_parent_stage(), public.web_recalc_progress() from public, anon, authenticated;
