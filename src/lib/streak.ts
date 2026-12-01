import type {
  ReadingActivityDay,
  StreakDaySlot,
  StreakSummary,
} from '../types/book';

export const DAILY_PAGE_GOAL = 1;
export const DAILY_POST_GOAL = 3;
export const DEFAULT_TIMEZONE = 'Europe/Warsaw';

const WEEKDAY_SHORT_PL = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'] as const;

export function isDailyGoalMet(pagesRead: number, postsRead: number): boolean {
  return pagesRead >= DAILY_PAGE_GOAL || postsRead >= DAILY_POST_GOAL;
}

export function getBrowserTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && tz.trim().length > 0) return tz;
  } catch {
    // Fallback below when Intl timezone is unavailable.
  }
  return DEFAULT_TIMEZONE;
}

export function getLocalDateString(
  date: Date = new Date(),
  timeZone: string = getBrowserTimeZone()
): string {
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // Fallback to UTC below when an invalid timezone is passed.
  }
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateParts(dateStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function shiftDateString(dateStr: string, deltaDays: number): string {
  const dt = parseDateParts(dateStr);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffDateStrings(
  laterDate: string,
  earlierDate: string
): number {
  const msPerDay = 86_400_000;
  return Math.round(
    (parseDateParts(laterDate).getTime() -
      parseDateParts(earlierDate).getTime()) /
      msPerDay
  );
}

export function calculateStreakSummary(
  days: ReadingActivityDay[],
  todayDate: string = getLocalDateString()
): StreakSummary {
  const byDate = new Map<string, ReadingActivityDay>();
  for (const day of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date)) continue;
    const goalMet = day.goalMet || isDailyGoalMet(day.pagesRead, day.postsRead);
    const existing = byDate.get(day.date);
    if (!existing) {
      byDate.set(day.date, {
        date: day.date,
        pagesRead: Math.max(0, day.pagesRead),
        postsRead: Math.max(0, day.postsRead),
        goalMet,
      });
    } else {
      const pagesRead = Math.max(existing.pagesRead, day.pagesRead);
      const postsRead = Math.max(existing.postsRead, day.postsRead);
      byDate.set(day.date, {
        date: day.date,
        pagesRead,
        postsRead,
        goalMet:
          existing.goalMet || goalMet || isDailyGoalMet(pagesRead, postsRead),
      });
    }
  }

  const todayRecord = byDate.get(todayDate);
  const todayPagesRead = todayRecord?.pagesRead ?? 0;
  const todayPostsRead = todayRecord?.postsRead ?? 0;
  const todayGoalMet = Boolean(todayRecord?.goalMet);

  const completedDates = [...byDate.values()]
    .filter((d) => d.goalMet && d.date <= todayDate)
    .map((d) => d.date)
    .sort();

  const completedSet = new Set(completedDates);
  const totalActiveDays = completedDates.length;

  // Longest streak across all recorded history
  let longestStreak = 0;
  let running = 0;
  let prevDate: string | null = null;
  for (const date of completedDates) {
    if (prevDate && diffDateStrings(date, prevDate) === 1) {
      running++;
    } else {
      running = 1;
    }
    if (running > longestStreak) longestStreak = running;
    prevDate = date;
  }

  // Current streak: anchored at today if completed today, otherwise at yesterday (at risk)
  const yesterdayDate = shiftDateString(todayDate, -1);
  let currentStreak = 0;
  let isStreakAtRisk = false;

  if (todayGoalMet) {
    let cursor = todayDate;
    while (completedSet.has(cursor)) {
      currentStreak++;
      cursor = shiftDateString(cursor, -1);
    }
  } else if (completedSet.has(yesterdayDate)) {
    isStreakAtRisk = true;
    let cursor = yesterdayDate;
    while (completedSet.has(cursor)) {
      currentStreak++;
      cursor = shiftDateString(cursor, -1);
    }
  }

  const last7Days: StreakDaySlot[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    const date = shiftDateString(todayDate, offset);
    const weekday = parseDateParts(date).getUTCDay();
    last7Days.push({
      date,
      label: WEEKDAY_SHORT_PL[weekday],
      goalMet: completedSet.has(date),
      isToday: offset === 0,
    });
  }

  return {
    currentStreak,
    longestStreak,
    todayGoalMet,
    todayPagesRead,
    todayPostsRead,
    isStreakAtRisk,
    totalActiveDays,
    last7Days,
  };
}

export function formatStreakDaysLabel(days: number): string {
  if (days === 1) return '1 dzień';
  return `${days} dni`;
}
