-- ALMN Projects · alta de clientes desde el panel admin (Edge Function web-create-client)

-- Busca un usuario existente de Supabase Auth por email (solo para la Edge Function).
create function public.web_find_auth_user(p_email text)
returns uuid language sql stable security definer set search_path = ''
as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1
$$;
revoke execute on function public.web_find_auth_user(text) from public, anon, authenticated;
grant execute on function public.web_find_auth_user(text) to service_role;

-- No avisar "cliente registrado" cuando lo creó un admin (cuenta con contraseña temporal).
create or replace function public.web_on_signup()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.role = 'cliente' and not exists (
    select 1 from auth.users u
    where u.id = new.id and (u.raw_user_meta_data ->> 'must_change_password') = 'true'
  ) then
    perform public.web_enqueue_staff('cliente_nuevo', 'signup:' || new.id,
      jsonb_build_object('name', new.full_name, 'email', new.email, 'company', new.company), true);
    perform public.web_kick_notifier();
  end if;
  return new;
end $$;
revoke execute on function public.web_on_signup() from public, anon, authenticated;
