-- An edit from a stale device must not recreate a deleted note.
create or replace function public.mutate_book(p_book_id uuid,p_action text,p_payload jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare b public.user_books; idx int; values_array int[]; target_column text; note jsonb;
begin
  select * into b from public.user_books where user_id = (select auth.uid()) and book_id = p_book_id for update;
  if not found then raise exception 'Książka została usunięta. Odśwież bibliotekę.'; end if;
  if p_action in ('read','bookmark','page_read','page_bookmark') then
    idx := (p_payload->>'index')::int;
    if idx is null or idx < (case when p_action like 'page_%' then 1 else 0 end)
      or idx >= (case when p_action like 'page_%' then coalesce(b.original_page_count,0)+1 else b.total_posts end) then
      raise exception 'Nieprawidłowy numer strony lub posta.';
    end if;
    target_column := case p_action when 'read' then 'read_indices' when 'bookmark' then 'bookmarked_indices'
      when 'page_read' then 'original_read_pages' else 'original_bookmarked_pages' end;
    values_array := case target_column when 'read_indices' then b.read_indices when 'bookmarked_indices' then b.bookmarked_indices
      when 'original_read_pages' then b.original_read_pages else b.original_bookmarked_pages end;
    if (case when p_action in ('bookmark','page_bookmark') then not (idx = any(values_array)) else coalesce((p_payload->>'value')::boolean,false) end) then
      select array_agg(distinct n order by n) into values_array from unnest(array_append(values_array,idx)) n;
    else values_array := array_remove(values_array,idx); end if;
    execute format('update public.user_books set %I = $1, last_read_at = $2 where user_id = $3 and book_id = $4',target_column)
      using values_array, floor(extract(epoch from clock_timestamp())*1000)::bigint, auth.uid(),p_book_id;
  elsif p_action = 'reset' then
    update public.user_books set read_indices = '{}' where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'page_reset' then
    update public.user_books set original_read_pages = '{}' where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'view' then
    update public.user_books set preferred_view = p_payload->>'value' where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'note_save' then
    note := p_payload->'note';
    if coalesce((p_payload->>'requireExisting')::boolean,false)
      and not exists(select 1 from jsonb_array_elements(b.notes) n where n->>'id' = note->>'id') then
      raise exception 'Notatka została usunięta na innym urządzeniu. Odśwież książkę.';
    end if;
    idx := (note->>'postIndex')::int;
    if note->>'id' is null or coalesce(trim(note->>'text'),'') = '' or idx is null
      or (idx >= 0 and idx >= b.total_posts) or (idx < 0 and -idx > coalesce(b.original_page_count,0)) then
      raise exception 'Nieprawidłowa notatka.';
    end if;
    update public.user_books set notes = coalesce((select jsonb_agg(n) from jsonb_array_elements(b.notes) n where n->>'id' <> note->>'id'),'[]') || jsonb_build_array(note)
      where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'note_delete' then
    update public.user_books set notes = coalesce((select jsonb_agg(n) from jsonb_array_elements(b.notes) n where n->>'id' <> p_payload->>'id'),'[]')
      where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'restore' then
    update public.user_books set
      read_indices = array(select distinct n::int from jsonb_array_elements_text(coalesce(p_payload->'readIndices','[]')) n where n::int >= 0 and n::int < b.total_posts),
      bookmarked_indices = array(select distinct n::int from jsonb_array_elements_text(coalesce(p_payload->'bookmarkedIndices','[]')) n where n::int >= 0 and n::int < b.total_posts),
      original_read_pages = array(select distinct n::int from jsonb_array_elements_text(coalesce(p_payload->'originalReadPages','[]')) n where n::int > 0 and n::int <= b.original_page_count),
      original_bookmarked_pages = array(select distinct n::int from jsonb_array_elements_text(coalesce(p_payload->'originalBookmarkedPages','[]')) n where n::int > 0 and n::int <= b.original_page_count),
      notes = coalesce(p_payload->'notes','[]')
      where user_id = auth.uid() and book_id = p_book_id;
  else raise exception 'Nieobsługiwana operacja.';
  end if;
  select * into b from public.user_books where user_id = auth.uid() and book_id = p_book_id;
  return to_jsonb(b);
end; $$;
