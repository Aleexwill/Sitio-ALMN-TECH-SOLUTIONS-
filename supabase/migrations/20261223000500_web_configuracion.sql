-- ALMN Projects · configuración editable por el admin desde el panel

grant select, insert, update on public.web_settings to authenticated;

create policy "config: admin ve" on public.web_settings
  for select to authenticated using ((select public.web_current_role()) = 'admin');
create policy "config: admin crea" on public.web_settings
  for insert to authenticated with check ((select public.web_current_role()) = 'admin');
create policy "config: admin edita" on public.web_settings
  for update to authenticated
  using ((select public.web_current_role()) = 'admin')
  with check ((select public.web_current_role()) = 'admin');

-- Valores válidos: URL https del sitio y remitente "Nombre <email>" o "email".
alter table public.web_settings add constraint web_settings_value_ok check (
  case key
    when 'site_url' then value ~ '^https://[a-z0-9.-]+(:[0-9]+)?/?$'
    when 'notify_from' then value ~ '^([^<>]{1,80} <)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$'
    else true
  end
);

-- Borrar un valor = volver al predeterminado.
grant delete on public.web_settings to authenticated;
create policy "config: admin borra" on public.web_settings
  for delete to authenticated using ((select public.web_current_role()) = 'admin');
