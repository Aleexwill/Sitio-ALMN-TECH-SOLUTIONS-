-- ALMN Projects · consultas, cambios y comentarios sobre partes de un documento/flujograma

create type public.web_doc_comment_kind as enum ('consulta', 'cambio', 'comentario');

create table public.web_document_comments (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.web_project_documents (id) on delete cascade,
  parent_id uuid references public.web_document_comments (id) on delete cascade,
  author_id uuid references public.web_profiles (id) on delete set null,
  kind public.web_doc_comment_kind not null default 'comentario',
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  -- Punto marcado en el flujo (en % del ancho/alto del documento) y el texto de esa parte.
  pos_x numeric(6,3) check (pos_x between 0 and 100),
  pos_y numeric(6,3) check (pos_y between 0 and 100),
  anchor_label text not null default '' check (char_length(anchor_label) <= 200),
  resolved boolean not null default false,
  created_at timestamptz not null default now(),
  check ((pos_x is null) = (pos_y is null)),
  check (parent_id is null or (pos_x is null and anchor_label = ''))
);
create index web_document_comments_doc_idx on public.web_document_comments (document_id, created_at);
create index web_document_comments_parent_idx on public.web_document_comments (parent_id);
create index web_document_comments_author_idx on public.web_document_comments (author_id);

-- ¿El usuario actual es el cliente del proyecto de este documento, y está compartido?
create function public.web_can_client_see_document(p_document uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.web_project_documents d join public.web_projects p on p.id = d.project_id
    where d.id = p_document and d.shared and p.client_id = (select auth.uid())
  )
$$;
revoke execute on function public.web_can_client_see_document(uuid) from public, anon;
grant execute on function public.web_can_client_see_document(uuid) to authenticated;

revoke all on public.web_document_comments from anon, authenticated;
grant select, insert, delete on public.web_document_comments to authenticated;
grant update (resolved) on public.web_document_comments to authenticated;
alter table public.web_document_comments enable row level security;

create policy "comentario doc: staff y cliente del documento ven" on public.web_document_comments
  for select to authenticated
  using ((select public.web_is_staff()) or public.web_can_client_see_document(document_id));
create policy "comentario doc: staff y cliente del documento comentan" on public.web_document_comments
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and not resolved
    and ((select public.web_is_staff()) or public.web_can_client_see_document(document_id))
    and (parent_id is null or exists (
      select 1 from public.web_document_comments r
      where r.id = web_document_comments.parent_id and r.document_id = web_document_comments.document_id and r.parent_id is null
    ))
  );
create policy "comentario doc: staff marca resuelto" on public.web_document_comments
  for update to authenticated
  using ((select public.web_is_staff())) with check ((select public.web_is_staff()));
create policy "comentario doc: staff o autor elimina" on public.web_document_comments
  for delete to authenticated
  using ((select public.web_is_staff()) or author_id = (select auth.uid()));

-- Avisos: comentario del cliente → equipo; consulta o respuesta del equipo → cliente.
create function public.web_on_document_comment()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare d public.web_project_documents; p public.web_projects; v_payload jsonb;
begin
  select * into d from public.web_project_documents where id = new.document_id;
  select * into p from public.web_projects where id = d.project_id;
  v_payload := jsonb_build_object('project_id', p.id, 'title', p.title, 'doc_title', d.title,
    'kind', new.kind, 'body', left(new.body, 500), 'anchor', new.anchor_label);
  if new.author_id = p.client_id then
    perform public.web_enqueue_staff('comentario_documento', 'dcom:' || new.id, v_payload);
  elsif d.shared then
    perform public.web_enqueue('consulta_documento', p.client_id, 'dcom:' || new.id, v_payload);
  end if;
  perform public.web_kick_notifier();
  return new;
end $$;
create trigger web_document_comment_notify after insert on public.web_document_comments
  for each row execute function public.web_on_document_comment();
revoke execute on function public.web_on_document_comment() from public, anon, authenticated;
