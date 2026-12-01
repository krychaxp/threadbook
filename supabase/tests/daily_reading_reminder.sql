-- Run against a migrated test database as postgres. Fixtures are rolled back.
begin;

create temp table reminder_fixtures (
  name text primary key,
  user_id uuid not null default gen_random_uuid()
);

insert into reminder_fixtures (name) values
  ('inactive'), ('page'), ('posts'), ('disabled'), ('no_device'),
  ('fixed_23'), ('primary_sent'), ('active_streak');

insert into auth.users (id, aud, role)
select user_id, 'authenticated', 'authenticated' from reminder_fixtures;

insert into public.user_notification_preferences (
  user_id, enabled, schedule_mode, reminder_hour, timezone, enabled_at,
  last_notified_at, last_notified_local_date
)
select user_id, name <> 'disabled', 'fixed',
  case when name = 'fixed_23' then 23 else 20 end,
  case when name = 'fixed_23' then 'Asia/Kathmandu' else 'Europe/Warsaw' end,
  '2026-01-01',
  case when name = 'primary_sent' then '2026-11-24 19:00:00+00'::timestamptz end,
  case when name = 'primary_sent' then '2026-11-24'::date end
from reminder_fixtures;

insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
select user_id, 'https://fcm.googleapis.com/fcm/send/' || user_id, 'key', 'auth'
from reminder_fixtures where name <> 'no_device';

insert into public.reading_activity_days (user_id, activity_date, pages_read, posts_read)
select user_id,
  case when name = 'active_streak' then '2026-11-23'::date else '2026-11-24'::date end,
  case when name = 'posts' then 0 else 1 end,
  case when name = 'posts' then 3 else 0 end
from reminder_fixtures where name in ('page', 'posts', 'active_streak');

grant select on reminder_fixtures to service_role;
set local role service_role;

do $$
declare
  due_names text[];
  deadline timestamptz;
  inactive_user uuid := (select user_id from reminder_fixtures where name = 'inactive');
  previous_push_user uuid := (select user_id from reminder_fixtures where name = 'primary_sent');
begin
  if has_function_privilege('authenticated', 'public.claim_daily_reading_reminder(uuid,date,timestamptz)', 'EXECUTE')
    or has_function_privilege('anon', 'public.claim_daily_reading_reminder(uuid,date,timestamptz)', 'EXECUTE') then
    raise exception 'Only the service role should be able to claim reminders.';
  end if;

  if exists (select 1 from public.get_due_smart_reminder_candidates('2026-11-24 21:00+00') where reminder_kind = 'rescue') then
    raise exception 'The old 22:00 rescue slot should be closed.';
  end if;

  select array_agg(f.name order by f.name) into due_names
  from public.get_due_smart_reminder_candidates('2026-11-24 22:00+00') c
  join reminder_fixtures f using (user_id)
  where c.reminder_kind = 'rescue';
  if due_names is distinct from array['active_streak', 'inactive', 'primary_sent'] then
    raise exception 'Unexpected 23:00 Warsaw recipients: %', due_names;
  end if;

  if not exists (
    select 1 from public.get_due_smart_reminder_candidates('2026-11-24 17:15+00') c
    join reminder_fixtures f using (user_id)
    where f.name = 'fixed_23' and c.reminder_kind = 'rescue'
  ) or exists (
    select 1 from public.get_due_smart_reminder_candidates('2026-11-24 17:15+00') c
    join reminder_fixtures f using (user_id)
    where f.name = 'fixed_23' and c.reminder_kind = 'primary'
  ) then
    raise exception 'A fixed 23:00 reminder in Kathmandu should use the daily slot exactly once.';
  end if;

  deadline := public.claim_daily_reading_reminder(previous_push_user, '2026-11-24', '2026-11-24 22:00+00');
  if deadline is distinct from '2026-11-24 23:00+00'::timestamptz
    or exists (select 1 from public.get_due_smart_reminder_candidates('2026-11-24 22:15+00') where user_id = previous_push_user)
    or public.claim_daily_reading_reminder(previous_push_user, '2026-11-24', '2026-11-24 22:15+00') is not null then
    raise exception 'The reminder should expire at local midnight and be claimed once per day.';
  end if;

  deadline := public.claim_daily_reading_reminder(inactive_user, '2026-07-24', '2026-07-24 21:00+00');
  if deadline is distinct from '2026-07-24 22:00+00'::timestamptz then
    raise exception 'The Warsaw deadline should follow daylight saving time.';
  end if;
end;
$$;

reset role;
insert into public.reading_activity_days (user_id, activity_date, pages_read)
select user_id, '2026-11-24', 1 from reminder_fixtures where name = 'inactive';

set local role service_role;
do $$
begin
  if public.claim_daily_reading_reminder(
    (select user_id from reminder_fixtures where name = 'inactive'),
    '2026-11-24', '2026-11-24 22:00+00'
  ) is not null then
    raise exception 'The send must be skipped when the goal was met after candidate selection.';
  end if;
end;
$$;

rollback;
