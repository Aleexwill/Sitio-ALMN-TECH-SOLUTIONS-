-- ALMN Projects · el avance del proyecto también cuenta los módulos que todavía no tienen etapas.
-- Cada módulo sin etapas pesa como una etapa: pendiente 0 %, en curso 50 %, completado 100 %.
-- Así un ERP con 3 de 4 módulos terminados no figura al 100 % si el cuarto aún no se planificó.

create or replace function public.web_project_progress(p_project uuid)
returns smallint language sql stable security definer set search_path = ''
as $$
  select round(avg(w))::smallint from (
    select case i.status when 'completada' then 100 when 'en_curso' then 50 else 0 end as w
      from public.web_schedule_items i
     where i.project_id = p_project
       and not exists (select 1 from public.web_schedule_items c where c.parent_id = i.id)
    union all
    select case f.status when 'completado' then 100 when 'en_curso' then 50 else 0 end
      from public.web_project_phases f
     where f.project_id = p_project
       and not exists (select 1 from public.web_schedule_items i where i.phase_id = f.id)
  ) s
  having count(*) > 0
$$;

create or replace function public.web_recalc_progress()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_project uuid := coalesce(new.project_id, old.project_id);
  v_pct smallint := public.web_project_progress(v_project);
begin
  if v_pct is not null then
    update public.web_projects set progress = v_pct where id = v_project and progress is distinct from v_pct;
  end if;
  return null;
end $$;

create trigger web_phase_progress after insert or update of status or delete on public.web_project_phases
  for each row execute function public.web_recalc_progress();

revoke execute on function public.web_project_progress(uuid), public.web_recalc_progress() from public, anon, authenticated;

-- Recalcula los proyectos que ya tienen módulos.
update public.web_projects p set progress = public.web_project_progress(p.id)
 where exists (select 1 from public.web_project_phases f where f.project_id = p.id)
   and public.web_project_progress(p.id) is not null;
