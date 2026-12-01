-- Cloud is the only persistent source of account data. Browser state is disposable.
create table public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz not null default now()
);
create table public.user_books (
  user_id uuid not null references auth.users(id) on delete cascade,
  file_hash text not null check (file_hash ~ '^[a-zA-Z0-9-]+$'),
  book_id uuid not null,
  title text not null,
  author text not null,
  format text not null check (format in ('pdf','epub')),
  file_size bigint not null check (file_size > 0 and file_size <= 52428800),
  storage_path text not null check (storage_path = user_id::text || '/' || file_hash || '.' || format),
  storage_ready boolean not null default false,
  total_posts int not null default 0 check (total_posts >= 0),
  original_page_count int check (original_page_count > 0),
  preferred_view text check (preferred_view in ('text','original')),
  cover_color text not null default '#3b82f6',
  read_indices int[] not null default '{}',
  bookmarked_indices int[] not null default '{}',
  original_read_pages int[] not null default '{}',
  original_bookmarked_pages int[] not null default '{}',
  notes jsonb not null default '[]'::jsonb check (jsonb_typeof(notes) = 'array'),
  created_at bigint not null,
  last_read_at bigint not null,
  updated_at timestamptz not null default now(),
  primary key (user_id,file_hash),
  unique (user_id,book_id)
);
create index user_books_user_last_read_idx on public.user_books (user_id,last_read_at desc);
alter table public.user_settings enable row level security;
alter table public.user_books enable row level security;
revoke all on public.user_settings, public.user_books from anon;
grant select,insert,update,delete on public.user_settings, public.user_books to authenticated;
create policy user_settings_own on public.user_settings for all to authenticated
using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy user_books_own on public.user_books for all to authenticated
using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create function public.check_user_books_quota() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare v_count int; v_bytes bigint;
begin
  if tg_op = 'UPDATE' and (new.user_id,new.file_hash,new.storage_path,new.file_size,new.book_id,new.format)
    is distinct from (old.user_id,old.file_hash,old.storage_path,old.file_size,old.book_id,old.format) then
    raise exception 'Nie można zmienić właściciela ani pliku książki.';
  end if;
  if tg_op = 'INSERT' then
    -- Lock quota per account, including simultaneous uploads from different devices.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text,0));
    select count(*),coalesce(sum(file_size),0) into v_count,v_bytes
      from public.user_books where user_id = new.user_id;
    if v_count >= 5 then raise exception 'BOOK_LIMIT_REACHED: Limit 5 książek na koncie.'; end if;
    if v_bytes + new.file_size > 52428800 then raise exception 'STORAGE_LIMIT_EXCEEDED: Limit 50 MB na koncie.'; end if;
  end if;
  new.updated_at := now();
  return new;
end; $$;
revoke all on function public.check_user_books_quota() from public,anon,authenticated;
create trigger check_user_books_quota before insert or update on public.user_books
for each row execute function public.check_user_books_quota();

-- Change only the requested field under a row lock, preserving other devices' edits.
create function public.mutate_book(p_book_id uuid,p_action text,p_payload jsonb default '{}')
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
revoke all on function public.mutate_book(uuid,text,jsonb) from public,anon;
grant execute on function public.mutate_book(uuid,text,jsonb) to authenticated;

create function public.patch_reader_settings(p_patch jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare result jsonb;
begin
  if jsonb_typeof(p_patch) <> 'object' then raise exception 'Nieprawidłowe ustawienia.'; end if;
  insert into public.user_settings(user_id,settings) values (auth.uid(),p_patch)
  on conflict (user_id) do update set settings = public.user_settings.settings || excluded.settings,updated_at = now()
  returning settings into result;
  return result;
end; $$;
revoke all on function public.patch_reader_settings(jsonb) from public,anon;
grant execute on function public.patch_reader_settings(jsonb) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('books','books',false,52428800,array['application/pdf','application/epub+zip'])
on conflict(id) do update set public = false,file_size_limit = excluded.file_size_limit,allowed_mime_types = excluded.allowed_mime_types;
create policy books_storage_select_own on storage.objects for select to authenticated
using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy books_storage_insert_reserved on storage.objects for insert to authenticated
with check (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (select 1 from public.user_books b where b.user_id = (select auth.uid()) and b.storage_path = name
    and b.file_size = (metadata->>'size')::bigint));
create policy books_storage_delete_own on storage.objects for delete to authenticated
using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid()::text));
