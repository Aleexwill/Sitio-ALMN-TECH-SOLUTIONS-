-- La política de insert consultaba la misma tabla (recursión infinita con RLS).
-- Se valida el comentario padre con una función SECURITY DEFINER.
create function public.web_is_root_comment(p_parent uuid, p_document uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.web_document_comments
    where id = p_parent and document_id = p_document and parent_id is null
  )
$$;
revoke execute on function public.web_is_root_comment(uuid, uuid) from public, anon;
grant execute on function public.web_is_root_comment(uuid, uuid) to authenticated;

drop policy "comentario doc: staff y cliente del documento comentan" on public.web_document_comments;
create policy "comentario doc: staff y cliente del documento comentan" on public.web_document_comments
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and not resolved
    and ((select public.web_is_staff()) or public.web_can_client_see_document(document_id))
    and (parent_id is null or public.web_is_root_comment(parent_id, document_id))
  );
