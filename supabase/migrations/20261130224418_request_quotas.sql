create schema threadbook_private;
revoke all on schema threadbook_private from public, anon, authenticated;
grant usage on schema threadbook_private to service_role;

create table threadbook_private.request_quotas (
  operation text not null,
  window_start timestamptz not null,
  subject text not null,
  requests integer not null check (requests > 0),
  primary key (operation, window_start, subject)
);

alter table threadbook_private.request_quotas enable row level security;
revoke all on threadbook_private.request_quotas from public, anon, authenticated;
grant select, insert, update, delete on threadbook_private.request_quotas to service_role;

create function public.claim_request_quota(p_operation text, p_user_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_unit text;
  v_account_limit integer;
  v_global_limit integer;
  v_start timestamptz;
begin
  if p_user_id is null or p_operation is null then
    return false;
  end if;

  case p_operation
    when 'quiz' then
      v_unit := 'day';
      v_account_limit := 10;
      v_global_limit := 100;
    when 'push_test' then
      v_unit := 'minute';
      v_account_limit := 1;
      v_global_limit := 30;
    else
      return false;
  end case;

  -- The account and shared counters advance together, even across app instances.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('threadbook:request-quota:' || p_operation, 0)
  );
  v_start := pg_catalog.date_trunc(v_unit, pg_catalog.clock_timestamp(), 'UTC');

  delete from threadbook_private.request_quotas
  where operation = p_operation and window_start < v_start;

  if exists (
    select 1
    from threadbook_private.request_quotas
    where operation = p_operation and window_start = v_start
      and ((subject = 'global' and requests >= v_global_limit)
        or (subject = p_user_id::text and requests >= v_account_limit))
  ) then
    return false;
  end if;

  insert into threadbook_private.request_quotas as quotas
    (operation, window_start, subject, requests)
  values
    (p_operation, v_start, 'global', 1),
    (p_operation, v_start, p_user_id::text, 1)
  on conflict (operation, window_start, subject)
  do update set requests = quotas.requests + 1;

  return true;
end;
$$;

revoke all on function public.claim_request_quota(text, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_request_quota(text, uuid) to service_role;
