-- Use the existing rescue slot for a daily 23:00 reminder when the reading goal is unmet.
create or replace function public.get_due_smart_reminder_candidates(p_now timestamptz default now())
returns table (
  user_id uuid,
  local_today date,
  current_streak int,
  days_inactive int,
  reminder_kind text,
  last_book_id uuid,
  last_book_title text,
  subscriptions jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with prefs as (
    select
      p.user_id,
      public.resolve_valid_timezone(p.timezone) as tz,
      p.schedule_mode,
      p.reminder_hour,
      p.enabled_at,
      p.updated_at,
      p.last_notified_at,
      p.last_notified_local_date,
      p.last_rescue_notified_local_date
    from public.user_notification_preferences p
    where p.enabled = true
  ),
  local_window as (
    select
      pr.*,
      (p_now at time zone pr.tz)::date as local_today,
      extract(hour from (p_now at time zone pr.tz))::int as local_hour,
      extract(minute from (p_now at time zone pr.tz))::int as local_minute
    from prefs pr
  ),
  with_target as (
    select
      lw.*,
      case
        when lw.schedule_mode = 'fixed' then lw.reminder_hour::int
        else coalesce(
          (select c.effective_hour from public.compute_auto_reminder_hour(lw.user_id, lw.local_today) c),
          20
        )
      end as target_hour
    from local_window lw
    where not exists (
      select 1
      from public.reading_activity_days rad
      where rad.user_id = lw.user_id
        and rad.activity_date = lw.local_today
        and rad.goal_met = true
    )
  ),
  eligible_slot as (
    select
      wt.*,
      case
        when wt.local_hour = 23
          and wt.last_rescue_notified_local_date is distinct from wt.local_today
          and (
            wt.last_notified_local_date is distinct from wt.local_today
            or wt.last_notified_at < (wt.local_today + time '23:00') at time zone wt.tz
          )
          then 'rescue'
        when wt.local_hour < 23
          and wt.local_hour = wt.target_hour
          and wt.local_minute < 15
          and wt.last_notified_local_date is distinct from wt.local_today
          then 'primary'
        else null
      end as reminder_kind
    from with_target wt
  ),
  eligible_time as (
    select es.*
    from eligible_slot es
    where es.reminder_kind is not null
  ),
  user_subs as (
    select
      s.user_id,
      jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'endpoint', s.endpoint,
          'p256dh', s.p256dh,
          'auth', s.auth
        )
      ) as subscriptions
    from public.push_subscriptions s
    join eligible_time et on et.user_id = s.user_id
    group by s.user_id
  ),
  goal_stats as (
    select
      et.user_id,
      et.local_today,
      et.reminder_kind,
      et.last_notified_at,
      et.enabled_at,
      et.updated_at,
      et.tz,
      (
        select max(rad.activity_date)
        from public.reading_activity_days rad
        where rad.user_id = et.user_id
          and rad.goal_met = true
          and rad.activity_date < et.local_today
      ) as last_goal_date,
      coalesce((
        with past_goals as (
          select
            rad.activity_date,
            row_number() over (order by rad.activity_date desc) as rn
          from public.reading_activity_days rad
          where rad.user_id = et.user_id
            and rad.goal_met = true
            and rad.activity_date < et.local_today
        )
        select count(*)::int
        from past_goals
        where activity_date = (et.local_today - rn::int)
      ), 0) as streak_until_yesterday
    from eligible_time et
  ),
  scored as (
    select
      gs.user_id,
      gs.local_today,
      gs.reminder_kind,
      gs.streak_until_yesterday as current_streak,
      case
        when gs.last_goal_date is not null then (gs.local_today - gs.last_goal_date)::int
        else greatest(
          1,
          (gs.local_today - (coalesce(gs.enabled_at, gs.updated_at) at time zone gs.tz)::date)::int
        )
      end as days_inactive,
      gs.last_notified_at
    from goal_stats gs
  )
  select
    sc.user_id,
    sc.local_today,
    sc.current_streak,
    sc.days_inactive,
    sc.reminder_kind,
    lb.book_id as last_book_id,
    lb.title as last_book_title,
    us.subscriptions
  from scored sc
  join user_subs us on us.user_id = sc.user_id
  left join lateral (
    select ub.book_id, ub.title
    from public.user_books ub
    where ub.user_id = sc.user_id
    order by ub.last_read_at desc
    limit 1
  ) lb on true
  where
    sc.reminder_kind = 'rescue'
    or sc.days_inactive <= 7
    or (
      sc.days_inactive between 8 and 30
      and (sc.last_notified_at is null or sc.last_notified_at <= p_now - interval '7 days')
    );
$$;

-- Claim immediately before sending so concurrent requests cannot send the same
-- reminder twice. Return local midnight as the expiration time for Web Push.
create function public.claim_daily_reading_reminder(
  p_user_id uuid,
  p_local_today date,
  p_now timestamptz
)
returns timestamptz
language sql
volatile
security invoker
set search_path = ''
as $$
  update public.user_notification_preferences p
  set last_rescue_notified_at = p_now,
      last_rescue_notified_local_date = p_local_today
  where p.user_id = p_user_id
    and p.enabled
    and p.last_rescue_notified_local_date is distinct from p_local_today
    and (p_now at time zone public.resolve_valid_timezone(p.timezone))
      >= p_local_today + time '23:00'
    and (p_now at time zone public.resolve_valid_timezone(p.timezone))
      < (p_local_today + 1)::timestamp
    and not exists (
      select 1 from public.reading_activity_days rad
      where rad.user_id = p.user_id
        and rad.activity_date = p_local_today
        and rad.goal_met
    )
  returning (p_local_today + 1)::timestamp at time zone public.resolve_valid_timezone(p.timezone);
$$;

grant select on public.reading_activity_days to service_role;
revoke all on function public.claim_daily_reading_reminder(uuid, date, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_daily_reading_reminder(uuid, date, timestamptz) to service_role;

-- Also cover the top of the local hour in zones with half- or quarter-hour offsets.
-- Keep the existing job's configuration and active state.
do $$
declare
  reminder_job_id bigint;
begin
  if to_regclass('cron.job') is not null then
    select jobid into reminder_job_id
    from cron.job
    where jobname = 'threadbook-hourly-reading-reminders';

    if reminder_job_id is not null then
      perform cron.alter_job(job_id := reminder_job_id, schedule := '*/15 * * * *');
    end if;
  end if;
end;
$$;
