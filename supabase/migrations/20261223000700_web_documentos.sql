-- ALMN Projects · documentos y diagramas por proyecto (HTML de artefactos de Claude o enlaces públicos)

create type public.web_document_kind as enum ('html', 'enlace');

create table public.web_project_documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.web_projects (id) on delete cascade,
  added_by uuid references public.web_profiles (id) on delete set null,
  kind public.web_document_kind not null,
  title text not null check (char_length(title) between 2 and 160),
  description text not null default '' check (char_length(description) <= 1000),
  url text check (url ~* '^https://[^\s]+$' and char_length(url) <= 2000),
  storage_path text unique,
  size_bytes int check (size_bytes between 1 and 5242880),
  shared boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (kind = 'enlace' and url is not null and storage_path is null)
    or (kind = 'html' and storage_path is not null and url is null)
  )
);
create index web_project_documents_project_idx on public.web_project_documents (project_id, created_at desc);
create index web_project_documents_added_by_idx on public.web_project_documents (added_by);
create trigger web_project_documents_touch before update on public.web_project_documents
  for each row execute function public.web_touch_updated_at();

revoke all on public.web_project_documents from anon, authenticated;
grant select, insert, update, delete on public.web_project_documents to authenticated;
alter table public.web_project_documents enable row level security;

create policy "documento: staff ve todo, cliente los compartidos de sus proyectos" on public.web_project_documents
  for select to authenticated
  using (
    (select public.web_is_staff())
    or (shared and exists (
      select 1 from public.web_projects p where p.id = project_id and p.client_id = (select auth.uid())
    ))
  );
create policy "documento: staff crea" on public.web_project_documents
  for insert to authenticated with check ((select public.web_is_staff()) and added_by = (select auth.uid()));
create policy "documento: staff edita" on public.web_project_documents
  for update to authenticated using ((select public.web_is_staff())) with check ((select public.web_is_staff()));
create policy "documento: staff elimina" on public.web_project_documents
  for delete to authenticated using ((select public.web_is_staff()));

-- Almacenamiento privado de los HTML (máx. 5 MB). Ruta: <project_id>/<uuid>.html
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('web-documentos', 'web-documentos', false, 5242880, array['text/html'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "web-documentos: staff sube" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'web-documentos' and (select public.web_is_staff()));
create policy "web-documentos: staff elimina" on storage.objects
  for delete to authenticated
  using (bucket_id = 'web-documentos' and (select public.web_is_staff()));
create policy "web-documentos: staff y cliente del proyecto leen" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'web-documentos'
    and (
      (select public.web_is_staff())
      or exists (
        select 1 from public.web_project_documents d
        join public.web_projects p on p.id = d.project_id
        where d.storage_path = name and d.shared and p.client_id = (select auth.uid())
      )
    )
  );

-- Aviso al cliente cuando se comparte un documento (al crearlo compartido o al pasar a compartido).
create function public.web_on_document()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare p public.web_projects;
begin
  if new.shared and (tg_op = 'INSERT' or not old.shared) then
    select * into p from public.web_projects where id = new.project_id;
    perform public.web_enqueue('documento_compartido', p.client_id, 'doc:' || new.id,
      jsonb_build_object('project_id', p.id, 'title', p.title, 'doc_title', new.title));
    perform public.web_kick_notifier();
  end if;
  return new;
end $$;
create trigger web_document_notify after insert or update of shared on public.web_project_documents
  for each row execute function public.web_on_document();
revoke execute on function public.web_on_document() from public, anon, authenticated;
