-- One-time setup in Supabase Dashboard -> SQL Editor (after enabling pg_cron and pg_net extensions).
-- 1. Enable extensions in Dashboard -> Database -> Extensions:
--    - pg_cron
--    - pg_net
-- 2. Store secrets in Supabase Vault (replace placeholder values with your real production URL and CRON_SECRET):
--
-- select vault.create_secret(
--   'https://threadbook.example/api/cron/reading-reminders',
--   'threadbook_cron_url',
--   'ThreadBook reading reminder endpoint'
-- );
-- select vault.create_secret(
--   '<YOUR_CRON_SECRET>',
--   'threadbook_cron_secret',
--   'Bearer token matching CRON_SECRET in the ThreadBook deployment'
-- );
--
-- 3. Run this section after the migrations. Scheduling by name updates the
--    existing job for the same database role without first removing it.
--    Quarter-hour ticks cover time zones offset by 30 or 45 minutes.
--    Only wake Vercel when a reminder is due. The endpoint rechecks eligibility
--    before sending, so no subscription data needs to travel in the request.

select cron.schedule(
  'threadbook-hourly-reading-reminders',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'threadbook_cron_url' limit 1),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'threadbook_cron_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  )
  where exists (
    select 1 from public.get_due_smart_reminder_candidates(now())
  );
  $$
);
