-- Run against a migrated test database as postgres. Every fixture is rolled back.
-- Example: psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/cloud_account.sql
begin;
select set_config('threadbook.test_user_a',gen_random_uuid()::text,true);
select set_config('threadbook.test_user_b',gen_random_uuid()::text,true);
select set_config('threadbook.test_book',gen_random_uuid()::text,true);
insert into auth.users(id,aud,role) values
(current_setting('threadbook.test_user_a')::uuid,'authenticated','authenticated'),
(current_setting('threadbook.test_user_b')::uuid,'authenticated','authenticated');
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('threadbook.test_user_a'),true);
insert into public.user_books(user_id,book_id,file_hash,title,author,format,file_size,storage_path,total_posts,original_page_count,created_at,last_read_at)
values (auth.uid(),current_setting('threadbook.test_book')::uuid,'fixture','Test','Test','pdf',100,auth.uid()::text||'/fixture.pdf',3,3,1,1);
select public.mutate_book(current_setting('threadbook.test_book')::uuid,'read','{"index":1,"value":true}');
select public.mutate_book(current_setting('threadbook.test_book')::uuid,'bookmark','{"index":1}');
select public.mutate_book(current_setting('threadbook.test_book')::uuid,'bookmark','{"index":1}');
select public.mutate_book(current_setting('threadbook.test_book')::uuid,'reset');
select public.mutate_book(current_setting('threadbook.test_book')::uuid,'page_read','{"index":2,"value":true}');
select public.mutate_book(current_setting('threadbook.test_book')::uuid,'page_reset');
select public.mutate_book(current_setting('threadbook.test_book')::uuid,'note_save','{"note":{"id":"stable-id","postIndex":1,"text":"before","createdAt":1,"updatedAt":1}}');
select public.mutate_book(current_setting('threadbook.test_book')::uuid,'note_save','{"note":{"id":"stable-id","postIndex":1,"text":"after","createdAt":1,"updatedAt":2}}');
do $$ begin
  if not exists(select 1 from public.user_books where notes->0->>'text' = 'after' and jsonb_array_length(notes)=1) then
    raise exception 'Note edits must replace the same stable note ID.';
  end if;
end; $$;
select public.mutate_book(current_setting('threadbook.test_book')::uuid,'note_delete','{"id":"stable-id"}');
do $$ begin
  begin
    perform public.mutate_book(current_setting('threadbook.test_book')::uuid,'note_save','{"requireExisting":true,"note":{"id":"stable-id","postIndex":1,"text":"stale edit","createdAt":1,"updatedAt":3}}');
    raise exception sqlstate 'XX000' using message='A stale edit recreated a deleted note.';
  exception when raise_exception then null;
  end;
end; $$;
do $$ begin
  if exists(select 1 from public.user_books where read_indices <> '{}' or bookmarked_indices <> '{}' or original_read_pages <> '{}' or notes <> '[]') then
    raise exception 'Reset, unbookmark and note deletion must persist exactly.';
  end if;
end; $$;
select public.patch_reader_settings('{"theme":"light"}');
select public.patch_reader_settings('{"fontSize":"lg"}');
do $$ begin
  if not exists(select 1 from public.user_settings where settings = '{"theme":"light","fontSize":"lg"}') then
    raise exception 'Settings patches must preserve unrelated fields.';
  end if;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('threadbook.test_user_b'),true);
do $$ begin
  if exists(select 1 from public.user_books) or exists(select 1 from public.user_settings) then raise exception 'Cross-account read leaked data.'; end if;
  begin
    perform public.mutate_book(current_setting('threadbook.test_book')::uuid,'read','{"index":1,"value":true}');
    raise exception sqlstate 'XX000' using message='Cross-account write unexpectedly succeeded.';
  exception when raise_exception then null;
  end;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('threadbook.test_user_a'),true);
delete from public.user_books where book_id=current_setting('threadbook.test_book')::uuid;
do $$ begin
  begin
    perform public.mutate_book(current_setting('threadbook.test_book')::uuid,'read','{"index":1,"value":true}');
    raise exception sqlstate 'XX000' using message='A stale write recreated a deleted book.';
  exception when raise_exception then null;
  end;
end; $$;
rollback;
