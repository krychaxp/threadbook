-- Run against an isolated, migrated database. All changes are rolled back.
begin;

do $$
begin
  if has_function_privilege('anon', 'public.claim_request_quota(text, uuid)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.claim_request_quota(text, uuid)', 'EXECUTE')
    or has_schema_privilege('authenticated', 'threadbook_private', 'USAGE') then
    raise exception 'Quota writes must only be available to the backend.';
  end if;
end;
$$;

set local role service_role;

do $$
declare
  v_account uuid := gen_random_uuid();
begin
  if public.claim_request_quota('unknown', v_account)
    or public.claim_request_quota('quiz', null) then
    raise exception 'Invalid quota claims must be rejected.';
  end if;

  for i in 1..10 loop
    if not public.claim_request_quota('quiz', v_account) then
      raise exception 'Account hit its daily quota too early.';
    end if;
  end loop;
  if public.claim_request_quota('quiz', v_account) then
    raise exception 'Account exceeded its daily quota.';
  end if;

  for i in 11..100 loop
    if not public.claim_request_quota('quiz', gen_random_uuid()) then
      raise exception 'Rejected account claims must not consume the shared allowance.';
    end if;
  end loop;
  if public.claim_request_quota('quiz', gen_random_uuid()) then
    raise exception 'Accounts exceeded the shared daily quota.';
  end if;

  if not public.claim_request_quota('push_test', v_account) then
    raise exception 'Test notifications must have an independent allowance.';
  end if;
end;
$$;

rollback;
