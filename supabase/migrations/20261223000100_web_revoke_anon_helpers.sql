-- Las funciones de rol solo las usan las políticas RLS de usuarios con sesión.
-- Se quita el acceso anónimo vía /rest/v1/rpc (aviso del linter de Supabase).
revoke execute on function public.web_current_role() from public, anon;
revoke execute on function public.web_is_staff() from public, anon;
grant execute on function public.web_current_role() to authenticated;
grant execute on function public.web_is_staff() to authenticated;
