-- Storage probes permission before upload with contentLength, then checks the
-- final object with size. Binary uploads keep Content-Length equal to file size.
drop policy books_storage_insert_reserved on storage.objects;
create policy books_storage_insert_reserved on storage.objects for insert to authenticated
with check (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (select 1 from public.user_books b where b.user_id = (select auth.uid()) and b.storage_path = name
    and b.file_size = coalesce((metadata->>'size')::bigint,(metadata->>'contentLength')::bigint)));
