-- Run with psql -v ON_ERROR_STOP=1 against an empty migrated test database
-- with pg_cron, pg_net and Vault. pg_net only sends requests after commit.
begin;

\ir ../cron_setup.sql

do $$
declare
  job_sql text;
  recipient uuid := gen_random_uuid();
  test_url text := 'https://threadbook.invalid/api/cron/reading-reminders';
  request_id bigint;
begin
  select command into strict job_sql from cron.job
  where jobname = 'threadbook-hourly-reading-reminders'
    and active and schedule = '*/15 * * * *';

  perform vault.create_secret(test_url, 'threadbook_cron_url');
  perform vault.create_secret('test-only', 'threadbook_cron_secret');

  -- Run the actual scheduled command at a fixed time, without waiting for cron.
  job_sql := replace(job_sql, 'now()', 'timestamptz ''2026-11-24 19:00+00''');
  execute job_sql into request_id;
  if request_id is not null then
    raise exception 'An empty run must not contact Vercel.';
  end if;

  insert into auth.users (id, aud, role)
  values (recipient, 'authenticated', 'authenticated');
  insert into public.user_notification_preferences (
    user_id, enabled, schedule_mode, reminder_hour, timezone, enabled_at
  ) values (recipient, true, 'fixed', 20, 'Europe/Warsaw', '2026-11-23');
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (recipient, 'https://fcm.googleapis.com/fcm/send/' || recipient, 'key', 'auth');

  execute job_sql into strict request_id;
  if not exists (
    select 1 from net.http_request_queue
    where id = request_id and url = test_url and method = 'POST'
      and headers->>'Authorization' = 'Bearer test-only'
      and convert_from(body, 'UTF8')::jsonb = '{}'::jsonb
      and timeout_milliseconds = 30000
  ) then
    raise exception 'Expected an authenticated reminder request with a 30s timeout.';
  end if;

  update public.user_notification_preferences
  set last_notified_local_date = '2026-11-24' where user_id = recipient;
  execute job_sql into request_id;
  if request_id is not null then
    raise exception 'An already sent reminder must not wake Vercel again.';
  end if;
end;
$$;

rollback;
