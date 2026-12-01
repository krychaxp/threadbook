import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { DEFAULT_TIMEZONE, getLocalDateString } from '@/lib/streak';
import { AUTO_REMINDER_FALLBACK_HOUR } from '@/lib/smartReminder';
import type { ReminderScheduleMode } from '@/types/book';

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const patchPreferencesSchema = z.object({
  enabled: z.boolean().optional(),
  scheduleMode: z.enum(['auto', 'fixed']).optional(),
  reminderHour: z.number().int().min(0).max(23).optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine(isValidTimeZone, { message: 'Nieprawidłowa strefa czasowa.' })
    .optional(),
});

function normalizeScheduleMode(
  value: string | undefined
): ReminderScheduleMode {
  return value === 'fixed' ? 'fixed' : 'auto';
}

async function resolveAutoHour(
  supabase: NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>,
  userId: string,
  timezone: string
): Promise<{ effectiveHour: number; sampleDays: number }> {
  const localToday = getLocalDateString(new Date(), timezone);
  const { data, error } = await supabase.rpc('compute_auto_reminder_hour', {
    p_user_id: userId,
    p_reference_date: localToday,
  });

  if (error || !Array.isArray(data) || data.length === 0) {
    return {
      effectiveHour: AUTO_REMINDER_FALLBACK_HOUR,
      sampleDays: 0,
    };
  }

  return {
    effectiveHour: data[0].effective_hour,
    sampleDays: data[0].sample_days,
  };
}

export async function GET(): Promise<Response> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return Response.json(
      { error: 'Brak konfiguracji Supabase na serwerze.' },
      { status: 503 }
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return Response.json({ error: 'Wymagane logowanie.' }, { status: 401 });
  }

  const [prefsRes, countRes] = await Promise.all([
    supabase
      .from('user_notification_preferences')
      .select('enabled, schedule_mode, reminder_hour, timezone')
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('push_subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id),
  ]);

  if (prefsRes.error) {
    return Response.json({ error: prefsRes.error.message }, { status: 500 });
  }
  if (countRes.error) {
    return Response.json({ error: countRes.error.message }, { status: 500 });
  }

  const scheduleMode = normalizeScheduleMode(prefsRes.data?.schedule_mode);
  const reminderHour =
    prefsRes.data?.reminder_hour ?? AUTO_REMINDER_FALLBACK_HOUR;
  const timezone = prefsRes.data?.timezone ?? DEFAULT_TIMEZONE;
  const autoEstimate = await resolveAutoHour(supabase, user.id, timezone);

  return Response.json(
    {
      enabled: prefsRes.data?.enabled ?? false,
      scheduleMode,
      reminderHour,
      effectiveReminderHour:
        scheduleMode === 'fixed' ? reminderHour : autoEstimate.effectiveHour,
      learnedSampleDays: autoEstimate.sampleDays,
      timezone,
      deviceCount: countRes.count ?? 0,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function PATCH(request: Request): Promise<Response> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return Response.json(
      { error: 'Brak konfiguracji Supabase na serwerze.' },
      { status: 503 }
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return Response.json({ error: 'Wymagane logowanie.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Nieprawidłowe dane żądania.' },
      { status: 400 }
    );
  }

  const parsed = patchPreferencesSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: 'Nieprawidłowe ustawienia powiadomień.' },
      { status: 400 }
    );
  }

  const { data: existing, error: readError } = await supabase
    .from('user_notification_preferences')
    .select('enabled, schedule_mode, reminder_hour, timezone, enabled_at')
    .eq('user_id', user.id)
    .maybeSingle();

  if (readError) {
    return Response.json({ error: readError.message }, { status: 500 });
  }

  const nextEnabled = parsed.data.enabled ?? existing?.enabled ?? false;
  const nextScheduleMode =
    parsed.data.scheduleMode ??
    (parsed.data.reminderHour === undefined
      ? normalizeScheduleMode(existing?.schedule_mode)
      : 'fixed');
  const nextHour =
    parsed.data.reminderHour ??
    existing?.reminder_hour ??
    AUTO_REMINDER_FALLBACK_HOUR;
  const nextTimezone =
    parsed.data.timezone ?? existing?.timezone ?? DEFAULT_TIMEZONE;
  const nowIso = new Date().toISOString();
  const nextEnabledAt = nextEnabled
    ? existing?.enabled
      ? (existing.enabled_at ?? nowIso)
      : nowIso
    : (existing?.enabled_at ?? null);

  const { data, error } = await supabase
    .from('user_notification_preferences')
    .upsert(
      {
        user_id: user.id,
        enabled: nextEnabled,
        schedule_mode: nextScheduleMode,
        reminder_hour: nextHour,
        timezone: nextTimezone,
        enabled_at: nextEnabledAt,
        updated_at: nowIso,
      },
      { onConflict: 'user_id' }
    )
    .select('enabled, schedule_mode, reminder_hour, timezone')
    .single();

  if (error) {
    return Response.json(
      { error: error.message || 'Nie udało się zapisać ustawień.' },
      { status: 500 }
    );
  }

  const [countRes, autoEstimate] = await Promise.all([
    supabase
      .from('push_subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id),
    resolveAutoHour(supabase, user.id, data.timezone),
  ]);

  const savedMode = normalizeScheduleMode(data.schedule_mode);

  return Response.json(
    {
      enabled: data.enabled,
      scheduleMode: savedMode,
      reminderHour: data.reminder_hour,
      effectiveReminderHour:
        savedMode === 'fixed' ? data.reminder_hour : autoEstimate.effectiveHour,
      learnedSampleDays: autoEstimate.sampleDays,
      timezone: data.timezone,
      deviceCount: countRes.count ?? 0,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
