-- Reading activity streaks and Web Push reminder notifications.

create table public.reading_activity_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_date date not null,
  pages_read int not null default 0 check (pages_read >= 0),
  posts_read int not null default 0 check (posts_read >= 0),
  goal_met boolean generated always as (pages_read >= 1 or posts_read >= 3) stored,
  updated_at timestamptz not null default now(),
  primary key (user_id, activity_date)
);

create index reading_activity_days_user_goal_idx
  on public.reading_activity_days (user_id, activity_date desc)
  where goal_met = true;

create table public.user_notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  reminder_hour smallint not null default 20 check (reminder_hour between 0 and 23),
  timezone text not null default 'Europe/Warsaw',
  enabled_at timestamptz,
  last_notified_at timestamptz,
  last_notified_local_date date,
  updated_at timestamptz not null default now()
);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null check (length(trim(p256dh)) > 0),
  auth text not null check (length(trim(auth)) > 0),
  user_agent text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  -- Keep the provider allowlist in sync with src/lib/pushEndpoint.ts.
  constraint push_subscriptions_supported_endpoint check (
    endpoint ~ $pattern$^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[^[:space:][:cntrl:]\\#]*$$pattern$
  )
);

create index push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

alter table public.reading_activity_days enable row level security;
alter table public.user_notification_preferences enable row level security;
alter table public.push_subscriptions enable row level security;

revoke all on public.reading_activity_days, public.user_notification_preferences, public.push_subscriptions from anon;
grant select, insert, update on public.reading_activity_days to authenticated;
grant select, insert, update, delete on public.user_notification_preferences to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, update on public.user_notification_preferences to service_role;
grant select, delete on public.push_subscriptions to service_role;

create policy reading_activity_days_own on public.reading_activity_days
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy user_notification_preferences_own on public.user_notification_preferences
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy push_subscriptions_own on public.push_subscriptions
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Safely resolve an IANA timezone name with fallback to Europe/Warsaw.
create or replace function public.resolve_valid_timezone(p_tz text)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    (select name from pg_catalog.pg_timezone_names where name = nullif(trim(p_tz), '') limit 1),
    'Europe/Warsaw'
  );
$$;

revoke all on function public.resolve_valid_timezone(text) from public, anon;
grant execute on function public.resolve_valid_timezone(text) to authenticated, service_role;

-- Claim or refresh a device push endpoint for the currently authenticated user.
create or replace function public.upsert_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_id uuid;
begin
  if v_user_id is null then
    raise exception 'Wymagane logowanie.';
  end if;
  if p_endpoint is null or p_endpoint !~ '^https://' then
    raise exception 'Nieprawidłowy adres subskrypcji Push.';
  end if;

  insert into public.push_subscriptions as existing (user_id, endpoint, p256dh, auth, user_agent, last_used_at)
  values (v_user_id, trim(p_endpoint), trim(p_p256dh), trim(p_auth), left(coalesce(p_user_agent, ''), 300), now())
  on conflict (endpoint) do update set
    user_id = v_user_id,
    p256dh = excluded.p256dh,
    auth = excluded.auth,
    user_agent = excluded.user_agent,
    last_used_at = now()
  where existing.user_id = v_user_id
    or (existing.p256dh = excluded.p256dh and existing.auth = excluded.auth)
  returning id into v_id;

  if v_id is null then
    raise exception 'Nie udało się zapisać subskrypcji Push.';
  end if;

  return v_id;
end;
$$;

revoke all on function public.upsert_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.upsert_push_subscription(text, text, text, text) to authenticated;

-- Extend mutate_book to atomically log daily reading activity on newly read pages/posts.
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
  v_today date;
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

    -- Record newly completed page or post towards the user's daily reading streak.
    if p_action in ('read', 'page_read') and v_should_mark and not v_was_present then
      select public.resolve_valid_timezone(
        coalesce(
          (select timezone from public.user_notification_preferences where user_id = auth.uid()),
          (select settings->>'timezone' from public.user_settings where user_id = auth.uid()),
          'Europe/Warsaw'
        )
      ) into v_tz;

      v_today := (pg_catalog.clock_timestamp() at time zone v_tz)::date;

      insert into public.reading_activity_days (user_id, activity_date, pages_read, posts_read, updated_at)
      values (
        auth.uid(),
        v_today,
        case when p_action = 'page_read' then 1 else 0 end,
        case when p_action = 'read' then 1 else 0 end,
        now()
      )
      on conflict (user_id, activity_date) do update set
        pages_read = public.reading_activity_days.pages_read + excluded.pages_read,
        posts_read = public.reading_activity_days.posts_read + excluded.posts_read,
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

-- Server-only RPC used by /api/cron/reading-reminders to fetch due push candidates.
create or replace function public.get_due_reminder_candidates(p_now timestamptz default now())
returns table (
  user_id uuid,
  local_today date,
  current_streak int,
  days_inactive int,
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
      p.reminder_hour,
      p.enabled_at,
      p.updated_at,
      p.last_notified_at,
      p.last_notified_local_date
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
  eligible_time as (
    select lw.*
    from local_window lw
    where lw.local_hour = lw.reminder_hour
      and lw.last_notified_local_date is distinct from lw.local_today
      and not exists (
        select 1
        from public.reading_activity_days rad
        where rad.user_id = lw.user_id
          and rad.activity_date = lw.local_today
          and rad.goal_met = true
      )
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
    sc.days_inactive <= 7
    or (
      sc.days_inactive between 8 and 30
      and (sc.last_notified_at is null or sc.last_notified_at <= p_now - interval '7 days')
    );
$$;

revoke all on function public.get_due_reminder_candidates(timestamptz) from public, anon, authenticated;
grant execute on function public.get_due_reminder_candidates(timestamptz) to service_role;
