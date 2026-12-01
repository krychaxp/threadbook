'use client';

import { Check, Flame, Trophy } from 'lucide-react';
import {
  DAILY_PAGE_GOAL,
  DAILY_POST_GOAL,
  formatStreakDaysLabel,
} from '../lib/streak';
import type { StreakSummary } from '../types/book';

interface StreakCardProps {
  streak: StreakSummary;
  variant?: 'compact' | 'full';
  onOpenReminders?: () => void;
}

export function StreakCard({
  streak,
  variant = 'full',
  onOpenReminders,
}: StreakCardProps) {
  const hasStreak = streak.currentStreak > 0;
  const isAtRisk = streak.isStreakAtRisk && !streak.todayGoalMet;

  const badgeToneClass = streak.todayGoalMet
    ? 'bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400'
    : isAtRisk
      ? 'bg-orange-500/15 text-orange-600 dark:bg-orange-500/20 dark:text-orange-400'
      : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400';

  const statusText = streak.todayGoalMet
    ? 'Cel na dziś zaliczony — świetna robota!'
    : isAtRisk
      ? 'Przeczytaj dziś 1 stronę lub 3 posty, aby nie stracić serii.'
      : streak.todayPostsRead > 0
        ? `Dziś: ${streak.todayPostsRead} / ${DAILY_POST_GOAL} postów (lub ${DAILY_PAGE_GOAL} strona PDF)`
        : `Cel dnia: ${DAILY_PAGE_GOAL} strona PDF lub ${DAILY_POST_GOAL} posty`;

  return (
    <section
      aria-label="Seria czytania"
      className={`rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/70 ${
        variant === 'compact' ? 'mb-6 p-3.5' : 'p-4'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${badgeToneClass}`}
          >
            <Flame
              aria-hidden="true"
              className={`h-5 w-5 ${hasStreak ? 'fill-current' : ''}`}
            />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {hasStreak
                  ? `Seria: ${formatStreakDaysLabel(streak.currentStreak)}`
                  : 'Rozpocznij serię czytania'}
              </h2>
              {isAtRisk && (
                <span className="inline-flex rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-semibold text-orange-700 dark:text-orange-300">
                  Zagrożona
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {statusText}
            </p>
          </div>
        </div>

        {variant === 'compact' && onOpenReminders && (
          <button
            type="button"
            onClick={onOpenReminders}
            className="shrink-0 rounded-xl border border-zinc-200 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Przypomnienia
          </button>
        )}

        {variant === 'full' && streak.longestStreak > 0 && (
          <div className="shrink-0 text-right">
            <p className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              <Trophy aria-hidden="true" className="h-3 w-3 text-amber-500" />
              Rekord
            </p>
            <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {formatStreakDaysLabel(streak.longestStreak)}
            </p>
          </div>
        )}
      </div>

      {/* Last 7 days strip */}
      <div
        className="mt-3.5 grid grid-cols-7 gap-1.5"
        aria-label="Aktywność z ostatnich 7 dni"
      >
        {streak.last7Days.map((slot) => (
          <div
            key={slot.date}
            className="flex flex-col items-center gap-1"
            title={`${slot.date}: ${slot.goalMet ? 'Cel zaliczony' : 'Brak aktywności'}`}
          >
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full border text-xs font-semibold transition ${
                slot.goalMet
                  ? 'border-amber-500 bg-amber-500 text-white dark:border-amber-400 dark:bg-amber-500 dark:text-zinc-950'
                  : slot.isToday
                    ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:border-blue-400 dark:text-blue-300'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-600'
              }`}
            >
              {slot.goalMet ? (
                <Check
                  aria-hidden="true"
                  className="h-3.5 w-3.5 stroke-[2.5]"
                />
              ) : slot.isToday ? (
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
              ) : null}
            </div>
            <span
              className={`text-[10px] font-medium ${
                slot.isToday
                  ? 'text-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-600 dark:text-zinc-400'
              }`}
            >
              {slot.label}
            </span>
          </div>
        ))}
      </div>

      {variant === 'full' && streak.totalActiveDays > 0 && (
        <p className="mt-3 border-t border-zinc-200 pt-2.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
          Łącznie dni z zaliczonym celem:{' '}
          <span className="font-semibold text-zinc-700 dark:text-zinc-200">
            {streak.totalActiveDays}
          </span>
        </p>
      )}
    </section>
  );
}
