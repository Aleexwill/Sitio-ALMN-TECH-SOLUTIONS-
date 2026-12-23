-- ALMN Projects · reintentar notificaciones fallidas desde el panel (solo admin)

create function public.web_retry_notifications(p_ids uuid[] default null)
returns int language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  if public.web_current_role() is distinct from 'admin' then
    raise exception 'Solo un administrador puede reintentar notificaciones.' using errcode = '42501';
  end if;
  update public.web_notifications
     set status = 'pendiente', attempts = 0, last_error = null, claimed_at = null
   where status = 'error' and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  if n > 0 then
    perform public.web_kick_notifier();
  end if;
  return n;
end $$;

revoke execute on function public.web_retry_notifications(uuid[]) from public, anon;
grant execute on function public.web_retry_notifications(uuid[]) to authenticated;
