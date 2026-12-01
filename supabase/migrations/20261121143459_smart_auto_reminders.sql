-- Smart adaptive reminder hours + 22:00 streak rescue reminder.

alter table public.reading_activity_days
  add column if not exists first_read_hour smallint
    check (first_read_hour between 0 and 23);

alter table public.user_notification_preferences
  add column if not exists schedule_mode text not null default 'fixed'
    check (schedule_mode in ('auto', 'fixed')),
  add column if not exists last_rescue_notified_at timestamptz,
  add column if not exists last_rescue_notified_local_date date;

-- Existing preferences came from the fixed-hour UI. New preferences start in auto.
alter table public.user_notification_preferences
  alter column schedule_mode set default 'auto';

-- Compute a personalized reminder hour from the user's recent 30-day reading habits.
-- Late-night reading (23:00-04:59) maps to 22:00 and early morning (05:00-07:59) maps to 08:00
-- so quiet hours (22:00-08:00) are always respected. Falls back to 20:00 until 3 days are recorded.
create or replace function public.compute_auto_reminder_hour(
  p_user_id uuid,
  p_reference_date date default current_date
)
returns table (
  effective_hour int,
  sample_days int
)
language sql
stable
security invoker
set search_path = ''
as $$
  with recent as (
    select
      case
        when rad.first_read_hour between 0 and 4 then 22
        when rad.first_read_hour = 23 then 22
        when rad.first_read_hour between 5 and 7 then 8
        else rad.first_read_hour::int
      end as mapped_hour,
      case
        when rad.activity_date >= (p_reference_date - 14) then 2
        else 1
      end as recency_weight
    from public.reading_activity_days rad
    where rad.user_id = p_user_id
      and rad.first_read_hour is not null
      and rad.activity_date >= (p_reference_date - 30)
      and rad.activity_date <= p_reference_date
  ),
  stats as (
    select count(*)::int as sample_days from recent
  ),
  scored as (
    select
      gs.h as candidate_hour,
      coalesce(sum(
        case
          when r.mapped_hour = gs.h then 2 * r.recency_weight
          when abs(r.mapped_hour - gs.h) = 1 then 1 * r.recency_weight
          else 0
        end
      ), 0) as score
    from pg_catalog.generate_series(8, 22) as gs(h)
    left join recent r on abs(r.mapped_hour - gs.h) <= 1
    group by gs.h
  ),
  best as (
    select candidate_hour
    from scored
    order by score desc, abs(candidate_hour - 20) asc, candidate_hour desc
    limit 1
  )
  select
    case when st.sample_days >= 3 then b.candidate_hour else 20 end as effective_hour,
    st.sample_days
  from stats st
  cross join best b;
$$;

revoke all on function public.compute_auto_reminder_hour(uuid, date) from public, anon;
grant execute on function public.compute_auto_reminder_hour(uuid, date) to authenticated, service_role;

-- Extend mutate_book to record first_read_hour (local hour of first reading activity that day).
create or replace function public.mutate_book(p_book_id uuid, p_action text, p_payload jsonb default '{}')
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  b public.user_books;
  idx int;
  values_array int[];
  target_column text;
  note jsonb;
  v_should_mark boolean;
  v_was_present boolean;
  v_tz text;
  v_now_local timestamp;
  v_today date;
  v_local_hour smallint;
begin
  select * into b from public.user_books where user_id = (select auth.uid()) and book_id = p_book_id for update;
  if not found then raise exception 'Książka została usunięta. Odśwież bibliotekę.'; end if;

  if p_action in ('read','bookmark','page_read','page_bookmark') then
    idx := (p_payload->>'index')::int;
    if idx is null or idx < (case when p_action like 'page_%' then 1 else 0 end)
      or idx >= (case when p_action like 'page_%' then coalesce(b.original_page_count,0)+1 else b.total_posts end) then
      raise exception 'Nieprawidłowy numer strony lub posta.';
    end if;
    target_column := case p_action
      when 'read' then 'read_indices'
      when 'bookmark' then 'bookmarked_indices'
      when 'page_read' then 'original_read_pages'
      else 'original_bookmarked_pages'
    end;
    values_array := case target_column
      when 'read_indices' then b.read_indices
      when 'bookmarked_indices' then b.bookmarked_indices
      when 'original_read_pages' then b.original_read_pages
      else b.original_bookmarked_pages
    end;
    v_was_present := idx = any(values_array);
    v_should_mark := case
      when p_action in ('bookmark','page_bookmark') then not v_was_present
      else coalesce((p_payload->>'value')::boolean, false)
    end;
    if v_should_mark then
      select array_agg(distinct n order by n) into values_array from unnest(array_append(values_array, idx)) n;
    else
      values_array := array_remove(values_array, idx);
    end if;
    execute format('update public.user_books set %I = $1, last_read_at = $2 where user_id = $3 and book_id = $4', target_column)
      using values_array, floor(extract(epoch from clock_timestamp())*1000)::bigint, auth.uid(), p_book_id;

    -- Record newly completed page or post towards the user's daily reading streak and habit hour.
    if p_action in ('read', 'page_read') and v_should_mark and not v_was_present then
      select public.resolve_valid_timezone(
        coalesce(
          (select timezone from public.user_notification_preferences where user_id = auth.uid()),
          (select settings->>'timezone' from public.user_settings where user_id = auth.uid()),
          'Europe/Warsaw'
        )
      ) into v_tz;

      v_now_local := pg_catalog.clock_timestamp() at time zone v_tz;
      v_today := v_now_local::date;
      v_local_hour := extract(hour from v_now_local)::smallint;

      insert into public.reading_activity_days (
        user_id,
        activity_date,
        pages_read,
        posts_read,
        first_read_hour,
        updated_at
      )
      values (
        auth.uid(),
        v_today,
        case when p_action = 'page_read' then 1 else 0 end,
        case when p_action = 'read' then 1 else 0 end,
        v_local_hour,
        now()
      )
      on conflict (user_id, activity_date) do update set
        pages_read = public.reading_activity_days.pages_read + excluded.pages_read,
        posts_read = public.reading_activity_days.posts_read + excluded.posts_read,
        first_read_hour = coalesce(public.reading_activity_days.first_read_hour, excluded.first_read_hour),
        updated_at = now();
    end if;
  elsif p_action = 'reset' then
    update public.user_books set read_indices = '{}' where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'page_reset' then
    update public.user_books set original_read_pages = '{}' where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'view' then
    update public.user_books set preferred_view = p_payload->>'value' where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'note_save' then
    note := p_payload->'note';
    if coalesce((p_payload->>'requireExisting')::boolean, false)
      and not exists(select 1 from jsonb_array_elements(b.notes) n where n->>'id' = note->>'id') then
      raise exception 'Notatka została usunięta na innym urządzeniu. Odśwież książkę.';
    end if;
    idx := (note->>'postIndex')::int;
    if note->>'id' is null or coalesce(trim(note->>'text'), '') = '' or idx is null
      or (idx >= 0 and idx >= b.total_posts) or (idx < 0 and -idx > coalesce(b.original_page_count, 0)) then
      raise exception 'Nieprawidłowa notatka.';
    end if;
    update public.user_books set notes = coalesce((select jsonb_agg(n) from jsonb_array_elements(b.notes) n where n->>'id' <> note->>'id'), '[]') || jsonb_build_array(note)
      where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'note_delete' then
    update public.user_books set notes = coalesce((select jsonb_agg(n) from jsonb_array_elements(b.notes) n where n->>'id' <> p_payload->>'id'), '[]')
      where user_id = auth.uid() and book_id = p_book_id;
  elsif p_action = 'restore' then
    update public.user_books set
      read_indices = array(select distinct n::int from jsonb_array_elements_text(coalesce(p_payload->'readIndices','[]')) n where n::int >= 0 and n::int < b.total_posts),
      bookmarked_indices = array(select distinct n::int from jsonb_array_elements_text(coalesce(p_payload->'bookmarkedIndices','[]')) n where n::int >= 0 and n::int < b.total_posts),
      original_read_pages = array(select distinct n::int from jsonb_array_elements_text(coalesce(p_payload->'originalReadPages','[]')) n where n::int > 0 and n::int <= b.original_page_count),
      original_bookmarked_pages = array(select distinct n::int from jsonb_array_elements_text(coalesce(p_payload->'originalBookmarkedPages','[]')) n where n::int > 0 and n::int <= b.original_page_count),
      notes = coalesce(p_payload->'notes','[]')
      where user_id = auth.uid() and book_id = p_book_id;
  else
    raise exception 'Nieobsługiwana operacja.';
  end if;

  select * into b from public.user_books where user_id = auth.uid() and book_id = p_book_id;
  return to_jsonb(b);
end;
$$;

-- Keep the original RPC available for deployments that still use fixed-hour scheduling.
create function public.get_due_smart_reminder_candidates(p_now timestamptz default now())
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
      p.last_rescue_notified_at,
      p.last_rescue_notified_local_date
    from public.user_notification_preferences p
    where p.enabled = true
  ),
  local_window as (
    select
      pr.*,
      (p_now at time zone pr.tz)::date as local_today,
      extract(hour from (p_now at time zone pr.tz))::int as local_hour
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
        when wt.local_hour = wt.target_hour
          and wt.last_notified_local_date is distinct from wt.local_today
          then 'primary'
        when wt.local_hour = 22
          and wt.target_hour <= 20
          and wt.last_rescue_notified_local_date is distinct from wt.local_today
          and wt.last_notified_local_date = wt.local_today
          and wt.last_notified_at <= p_now - interval '90 minutes'
          then 'rescue'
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
    (
      sc.reminder_kind = 'rescue'
      and sc.current_streak >= 1
      and sc.days_inactive = 1
    )
    or (
      sc.reminder_kind = 'primary'
      and (
        sc.days_inactive <= 7
        or (
          sc.days_inactive between 8 and 30
          and (sc.last_notified_at is null or sc.last_notified_at <= p_now - interval '7 days')
        )
      )
    );
$$;

revoke all on function public.get_due_smart_reminder_candidates(timestamptz) from public, anon, authenticated;
grant execute on function public.get_due_smart_reminder_candidates(timestamptz) to service_role;
