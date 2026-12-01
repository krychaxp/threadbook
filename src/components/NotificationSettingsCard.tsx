'use client';

import { useCallback, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  Bell,
  BellOff,
  BellRing,
  Clock,
  Loader2,
  Send,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import {
  getCurrentPushSubscription,
  getPushSupportState,
  subscribeCurrentDeviceToPush,
  unsubscribeCurrentDeviceFromPush,
  type PushSupportState,
} from '../lib/pushClient';
import {
  AUTO_REMINDER_FALLBACK_HOUR,
  AUTO_REMINDER_MIN_SAMPLES,
  DAILY_REMINDER_HOUR,
} from '../lib/smartReminder';
import { DEFAULT_TIMEZONE, getBrowserTimeZone } from '../lib/streak';
import type {
  NotificationPreferences,
  ReminderScheduleMode,
} from '../types/book';
import type { ToastMessage } from './Toast';

interface NotificationSettingsCardProps {
  user: User | null;
  isOffline: boolean;
  onNotify: (kind: ToastMessage['kind'], text: string) => void;
}

const REMINDER_HOURS = Array.from({ length: 17 }, (_, i) => i + 7); // 07:00 .. 23:00

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function NotificationSettingsCard({
  user,
  isOffline,
  onNotify,
}: NotificationSettingsCardProps) {
  const [supportState, setSupportState] =
    useState<PushSupportState>('unsupported');
  const [permission, setPermission] =
    useState<NotificationPermission>('default');
  const [prefs, setPrefs] = useState<NotificationPreferences>({
    enabled: false,
    scheduleMode: 'auto',
    reminderHour: AUTO_REMINDER_FALLBACK_HOUR,
    effectiveReminderHour: AUTO_REMINDER_FALLBACK_HOUR,
    learnedSampleDays: 0,
    timezone: DEFAULT_TIMEZONE,
    deviceCount: 0,
  });
  const [deviceSubscribed, setDeviceSubscribed] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  const loadPreferences = useCallback(async () => {
    const support = getPushSupportState();
    const currentPermission: NotificationPermission =
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'default';

    if (!user || isOffline) {
      return {
        support,
        currentPermission,
        sub: null as PushSubscription | null,
        data: null as NotificationPreferences | null,
      };
    }

    const [prefRes, sub] = await Promise.all([
      fetch('/api/push/preferences', { cache: 'no-store' }).catch(() => null),
      support === 'supported'
        ? getCurrentPushSubscription()
        : Promise.resolve(null),
    ]);

    let data: NotificationPreferences | null = null;
    if (prefRes?.ok) {
      data = (await prefRes.json()) as NotificationPreferences;

      const currentTz = getBrowserTimeZone();
      if (data.enabled && currentTz && data.timezone !== currentTz) {
        const tzRes = await fetch('/api/push/preferences', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ timezone: currentTz }),
        }).catch(() => null);
        if (tzRes?.ok) {
          data = (await tzRes.json()) as NotificationPreferences;
        }
      }
    }

    return { support, currentPermission, sub, data };
  }, [user, isOffline]);

  useEffect(() => {
    let active = true;
    void loadPreferences()
      .then((result) => {
        if (!active) return;
        setSupportState(result.support);
        setPermission(result.currentPermission);
        setDeviceSubscribed(Boolean(result.sub));
        if (result.data) setPrefs(result.data);
        setHydrated(true);
      })
      .catch(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
    };
  }, [loadPreferences]);

  const loading = Boolean(user && !isOffline && !hydrated);

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    if (!user || isOffline || saving) return;
    setSaving(true);
    try {
      if (nextEnabled) {
        await subscribeCurrentDeviceToPush();
        setDeviceSubscribed(true);
        if (typeof window !== 'undefined' && 'Notification' in window) {
          setPermission(Notification.permission);
        }
      } else {
        await unsubscribeCurrentDeviceFromPush();
        setDeviceSubscribed(false);
      }

      const timezone = getBrowserTimeZone();
      const response = await fetch('/api/push/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: nextEnabled,
          scheduleMode: prefs.scheduleMode,
          reminderHour: prefs.reminderHour,
          timezone,
        }),
      });
      if (!response.ok) {
        const err = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          err?.error || 'Nie udało się zapisać ustawień przypomnień.'
        );
      }

      const updated = (await response.json()) as NotificationPreferences;
      setPrefs(updated);
      onNotify(
        'success',
        nextEnabled
          ? updated.scheduleMode === 'auto'
            ? `Przypomnienia włączone — automatycznie ok. ${formatHour(updated.effectiveReminderHour)}.`
            : `Przypomnienia włączone — codziennie o ${formatHour(updated.reminderHour)}.`
          : 'Przypomnienia o czytaniu wyłączone.'
      );
    } catch (error) {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermission(Notification.permission);
      }
      onNotify(
        'error',
        error instanceof Error
          ? error.message
          : 'Nie udało się zmienić ustawień powiadomień.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleAddCurrentDevice = async () => {
    if (!user || isOffline || saving) return;
    setSaving(true);
    try {
      await subscribeCurrentDeviceToPush();
      setDeviceSubscribed(true);
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermission(Notification.permission);
      }
      const latest = await loadPreferences();
      if (latest.data) setPrefs(latest.data);
      onNotify('success', 'To urządzenie zostało dodane do przypomnień.');
    } catch (error) {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermission(Notification.permission);
      }
      onNotify(
        'error',
        error instanceof Error
          ? error.message
          : 'Nie udało się aktywować powiadomień na tym urządzeniu.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleChangeScheduleMode = async (nextMode: ReminderScheduleMode) => {
    if (!user || isOffline || saving || prefs.scheduleMode === nextMode) return;
    setSaving(true);
    try {
      const response = await fetch('/api/push/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scheduleMode: nextMode,
          timezone: getBrowserTimeZone(),
        }),
      });
      if (!response.ok) {
        throw new Error('Nie udało się zmienić trybu harmonogramu.');
      }
      const updated = (await response.json()) as NotificationPreferences;
      setPrefs(updated);
      onNotify(
        'success',
        nextMode === 'auto'
          ? `Tryb automatyczny aktywny — obecnie ok. ${formatHour(updated.effectiveReminderHour)}.`
          : `Ustawiono stałą godzinę przypomnienia: ${formatHour(updated.reminderHour)}.`
      );
    } catch (error) {
      onNotify(
        'error',
        error instanceof Error
          ? error.message
          : 'Nie udało się zmienić trybu harmonogramu.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleChangeHour = async (nextHour: number) => {
    if (!user || isOffline || saving) return;
    setSaving(true);
    try {
      const response = await fetch('/api/push/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scheduleMode: 'fixed',
          reminderHour: nextHour,
          timezone: getBrowserTimeZone(),
        }),
      });
      if (!response.ok) {
        throw new Error('Nie udało się zaktualizować godziny przypomnienia.');
      }
      const updated = (await response.json()) as NotificationPreferences;
      setPrefs(updated);
      onNotify(
        'success',
        `Godzina przypomnienia zmieniona na ${formatHour(updated.reminderHour)}.`
      );
    } catch (error) {
      onNotify(
        'error',
        error instanceof Error
          ? error.message
          : 'Nie udało się zaktualizować godziny przypomnienia.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    if (!user || isOffline || sendingTest) return;
    setSendingTest(true);
    try {
      const sub = await getCurrentPushSubscription();
      const response = await fetch('/api/push/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub ? { endpoint: sub.endpoint } : {}),
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        sent?: number;
      } | null;
      if (!response.ok) {
        throw new Error(
          data?.error || 'Nie udało się wysłać testowego powiadomienia.'
        );
      }
      onNotify('success', 'Wysłano testowe powiadomienie.');
    } catch (error) {
      onNotify(
        'error',
        error instanceof Error
          ? error.message
          : 'Nie udało się wysłać testowego powiadomienia.'
      );
    } finally {
      setSendingTest(false);
    }
  };

  const isAutoLearned = prefs.learnedSampleDays >= AUTO_REMINDER_MIN_SAMPLES;

  return (
    <section
      aria-label="Przypomnienia o czytaniu"
      className="rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              prefs.enabled && deviceSubscribed
                ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
            }`}
          >
            {prefs.enabled && deviceSubscribed ? (
              <BellRing aria-hidden="true" className="h-5 w-5" />
            ) : (
              <Bell aria-hidden="true" className="h-5 w-5" />
            )}
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Przypomnienia o czytaniu
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Krótkie powiadomienie, gdy nie przeczytasz jeszcze strony danego
              dnia
            </p>
          </div>
        </div>
      </div>

      <div className="mt-3.5 border-t border-zinc-200 pt-3.5 dark:border-zinc-800">
        {!user ? (
          <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Twoja seria działa lokalnie, ale codzienne powiadomienia Push
            wymagają darmowego logowania przez Google — dzięki temu serwer wie,
            czy udało Ci się już dziś przeczytać stronę.
          </p>
        ) : supportState === 'ios-requires-pwa' ? (
          <div className="rounded-xl bg-blue-500/10 p-3 text-xs text-blue-900 dark:text-blue-100">
            <p className="flex items-center gap-1.5 font-semibold">
              <Smartphone aria-hidden="true" className="h-4 w-4 shrink-0" />
              Na iPhone / iPad wymagana jest instalacja PWA
            </p>
            <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-blue-800 dark:text-blue-200">
              <li>
                Kliknij przycisk <strong>Udostępnij</strong> w pasku Safari.
              </li>
              <li>
                Wybierz <strong>Dodaj do ekranu początkowego</strong>.
              </li>
              <li>
                Otwórz ThreadBook z nowej ikony na ekranie i włącz przypomnienia
                tutaj.
              </li>
            </ol>
          </div>
        ) : supportState === 'unconfigured' ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Powiadomienia Web Push nie są jeszcze skonfigurowane w tym
            środowisku (brak klucza VAPID).
          </p>
        ) : supportState === 'unsupported' ? (
          <p className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <BellOff aria-hidden="true" className="h-4 w-4 shrink-0" />
            Ta przeglądarka nie obsługuje powiadomień Web Push.
          </p>
        ) : loading ? (
          <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <Loader2
              aria-hidden="true"
              className="h-4 w-4 motion-safe:animate-spin"
            />
            Wczytywanie ustawień powiadomień...
          </div>
        ) : (
          <div className="space-y-3.5">
            {permission === 'denied' && (
              <p className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                Powiadomienia są zablokowane w ustawieniach tej przeglądarki.
                Odblokuj uprawnienie dla tej strony, aby móc je włączyć.
              </p>
            )}

            <div className="flex items-center justify-between gap-3">
              <label htmlFor="push-reminders-toggle" className="cursor-pointer">
                <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Codzienne przypomnienia Push
                </span>
                <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                  Wysyłane tylko wtedy, gdy nie zaliczysz jeszcze dzisiejszego
                  celu
                </span>
              </label>
              <input
                id="push-reminders-toggle"
                type="checkbox"
                checked={prefs.enabled}
                disabled={isOffline || saving || permission === 'denied'}
                onChange={(e) => void handleToggleEnabled(e.target.checked)}
                className="h-5 w-5 shrink-0 rounded accent-blue-600 disabled:opacity-50"
              />
            </div>

            {prefs.enabled && !deviceSubscribed && permission !== 'denied' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-50 px-3 py-2.5 text-xs dark:bg-zinc-900/70">
                <span className="text-zinc-600 dark:text-zinc-300">
                  Przypomnienia są aktywne na koncie, ale nie na tym urządzeniu.
                </span>
                <button
                  type="button"
                  disabled={isOffline || saving}
                  onClick={() => void handleAddCurrentDevice()}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
                >
                  Włącz na tym urządzeniu
                </button>
              </div>
            )}

            <fieldset className="min-w-0 space-y-2">
              <legend className="text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
                Pora przypomnienia
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isOffline || saving}
                  aria-pressed={prefs.scheduleMode === 'auto'}
                  onClick={() => void handleChangeScheduleMode('auto')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                    prefs.scheduleMode === 'auto'
                      ? 'border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                      : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                  }`}
                >
                  <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                  Automatyczna
                </button>
                <button
                  type="button"
                  disabled={isOffline || saving}
                  aria-pressed={prefs.scheduleMode === 'fixed'}
                  onClick={() => void handleChangeScheduleMode('fixed')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                    prefs.scheduleMode === 'fixed'
                      ? 'border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                      : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                  }`}
                >
                  <Clock aria-hidden="true" className="h-3.5 w-3.5" />
                  Stała godzina
                </button>
              </div>

              {prefs.scheduleMode === 'auto' ? (
                <div className="rounded-xl bg-zinc-50 px-3 py-2.5 text-xs text-zinc-600 dark:bg-zinc-900/70 dark:text-zinc-300">
                  {isAutoLearned ? (
                    <p>
                      Dopasowano do Twoich nawyków:{' '}
                      <strong className="text-zinc-900 dark:text-zinc-100">
                        ok. {formatHour(prefs.effectiveReminderHour)}
                      </strong>{' '}
                      (na podstawie {prefs.learnedSampleDays} dni).
                    </p>
                  ) : (
                    <p>
                      Uczymy się Twojej pory czytania ({prefs.learnedSampleDays}
                      /{AUTO_REMINDER_MIN_SAMPLES} dni) — na start przypominamy
                      o{' '}
                      <strong className="text-zinc-900 dark:text-zinc-100">
                        {formatHour(prefs.effectiveReminderHour)}
                      </strong>
                      .
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label
                    htmlFor="reminder-hour-select"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    <Clock
                      aria-hidden="true"
                      className="h-3.5 w-3.5 text-zinc-400"
                    />
                    Wybrana godzina
                  </label>
                  <select
                    id="reminder-hour-select"
                    value={prefs.reminderHour}
                    disabled={isOffline || saving}
                    onChange={(e) =>
                      void handleChangeHour(Number(e.target.value))
                    }
                    className="rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    {REMINDER_HOURS.map((hour) => (
                      <option key={hour} value={hour}>
                        {formatHour(hour)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                O {formatHour(DAILY_REMINDER_HOUR)} czasu lokalnego wyślemy
                przypomnienie, jeśli nie zrealizujesz dziennego celu (1 strona
                lub 3 posty).
              </p>
            </fieldset>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>Strefa czasowa: {prefs.timezone}</span>
              {prefs.enabled && deviceSubscribed && (
                <button
                  type="button"
                  disabled={isOffline || sendingTest}
                  onClick={() => void handleSendTest()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  {sendingTest ? (
                    <Loader2
                      aria-hidden="true"
                      className="h-3.5 w-3.5 motion-safe:animate-spin"
                    />
                  ) : (
                    <Send aria-hidden="true" className="h-3.5 w-3.5" />
                  )}
                  Wyślij test
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
