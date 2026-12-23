-- ALMN Projects · los módulos se cierran solo con "Completar e iniciar el siguiente".
-- Antes, un módulo se completaba solo cuando todas sus etapas cargadas estaban completas; si se marcaba
-- la primera etapa como completada antes de cargar el resto, el módulo se cerraba y arrancaba el siguiente
-- antes de tiempo. Ahora las etapas solo lo ponen "en curso" (al empezar una, o si se reabre una etapa
-- de un módulo completado); el cierre lo decide el equipo.

create or replace function public.web_sync_phase_from_stages()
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
    -- Pendiente → en curso cuando empieza alguna etapa.
    update public.web_project_phases set status = 'en_curso'
     where id = v_phase and status = 'pendiente' and v_started > 0;
    -- Completado → en curso si se reabre una etapa (o se agrega una nueva sin completar).
    update public.web_project_phases set status = 'en_curso'
     where id = v_phase and status = 'completado' and v_done < v_total;
  end loop;
  return null;
end $$;

revoke execute on function public.web_sync_phase_from_stages() from public, anon, authenticated;
