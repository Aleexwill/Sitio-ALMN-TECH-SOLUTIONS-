-- Cada reintento manual usa una clave de idempotencia nueva en Resend (id:reintentos),
-- así no se reutiliza la respuesta guardada del intento anterior.
alter table public.web_notifications add column manual_retries int not null default 0;

create or replace function public.web_retry_notifications(p_ids uuid[] default null)
returns int language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  if public.web_current_role() is distinct from 'admin' then
    raise exception 'Solo un administrador puede reintentar notificaciones.' using errcode = '42501';
  end if;
  update public.web_notifications
     set status = 'pendiente', attempts = 0, last_error = null, claimed_at = null,
         manual_retries = manual_retries + 1
   where status = 'error' and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  if n > 0 then
    perform public.web_kick_notifier();
  end if;
  return n;
end $$;

drop function public.web_claim_notifications(int);
create function public.web_claim_notifications(p_limit int default 20)
returns table (id uuid, event text, payload jsonb, attempts int, manual_retries int, email text, full_name text, role public.web_role)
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
  returning n.id, n.event, n.payload, n.attempts, n.manual_retries, pr.email, pr.full_name, pr.role
$$;
revoke execute on function public.web_claim_notifications(int) from public, anon, authenticated;
grant execute on function public.web_claim_notifications(int) to service_role;
