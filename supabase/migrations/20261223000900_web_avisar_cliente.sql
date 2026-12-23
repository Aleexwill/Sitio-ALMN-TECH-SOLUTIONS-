-- ALMN Projects · avisar al cliente a demanda (email) de lo que se comparte con él.
-- Los documentos ya no avisan solos: el equipo elige al compartir si avisar por email y/o WhatsApp.

drop trigger web_document_notify on public.web_project_documents;
drop function public.web_on_document();

create function public.web_notify_shared(p_kind text, p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  p public.web_projects;
  c public.web_profiles;
  v_event text;
  v_payload jsonb;
begin
  if not public.web_is_staff() then
    raise exception 'Solo el equipo puede avisar al cliente.' using errcode = '42501';
  end if;

  if p_kind = 'documento' then
    select pr.* into p from public.web_project_documents d join public.web_projects pr on pr.id = d.project_id
     where d.id = p_id and d.shared;
    v_event := 'documento_compartido';
    v_payload := jsonb_build_object('doc_title', (select title from public.web_project_documents where id = p_id));
  elsif p_kind = 'enlace' then
    select pr.* into p from public.web_project_links l join public.web_projects pr on pr.id = l.project_id where l.id = p_id;
    v_event := 'enlace_compartido';
    v_payload := jsonb_build_object('link_title', (select title from public.web_project_links where id = p_id));
  elsif p_kind = 'cronograma' then
    select * into p from public.web_projects where id = p_id and schedule_shared;
    v_event := 'cronograma_compartido';
    v_payload := '{}'::jsonb;
  else
    raise exception 'Tipo desconocido: %', p_kind using errcode = '22023';
  end if;

  if p.id is null then
    raise exception 'Primero compártelo con el cliente.' using errcode = 'P0002';
  end if;
  select * into c from public.web_profiles where id = p.client_id;
  if c.id is null or not c.active then
    raise exception 'El proyecto no tiene un cliente activo.' using errcode = 'P0002';
  end if;
  if not c.notify_email then
    raise exception 'El cliente desactivó los avisos por email en su portal.' using errcode = 'P0001';
  end if;

  perform public.web_enqueue(v_event, c.id,
    'manual:' || p_kind || ':' || p_id || ':' || extract(epoch from clock_timestamp())::text,
    v_payload || jsonb_build_object('project_id', p.id, 'title', p.title));
  perform public.web_kick_notifier();
end $$;

revoke execute on function public.web_notify_shared(text, uuid) from public, anon;
grant execute on function public.web_notify_shared(text, uuid) to authenticated;
