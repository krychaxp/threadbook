-- A direct metadata delete must not leave bytes behind and free quota twice.
create function public.check_book_file_removed() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'books' and name = old.storage_path) then
    raise exception 'Najpierw usuń plik książki z Storage.';
  end if;
  return old;
end; $$;
revoke all on function public.check_book_file_removed() from public,anon,authenticated;
create trigger check_book_file_removed before delete on public.user_books
for each row execute function public.check_book_file_removed();
