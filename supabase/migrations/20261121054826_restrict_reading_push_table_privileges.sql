-- Keep notification table grants scoped to the operations ThreadBook performs.
revoke all on table public.reading_activity_days, public.user_notification_preferences, public.push_subscriptions from public;
revoke truncate, references, trigger on table public.reading_activity_days, public.user_notification_preferences, public.push_subscriptions from authenticated, service_role;
revoke delete on table public.reading_activity_days from authenticated;
revoke insert, update on table public.push_subscriptions from authenticated;
