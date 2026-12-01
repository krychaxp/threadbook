import { diffDateStrings } from './streak';

export const AUTO_REMINDER_FALLBACK_HOUR = 20;
export const AUTO_REMINDER_MIN_SAMPLES = 3;
export const AUTO_REMINDER_QUIET_START_HOUR = 8;
export const AUTO_REMINDER_QUIET_END_HOUR = 22;
export const DAILY_REMINDER_HOUR = 23;

export interface ReadingHourSample {
  date: string; // YYYY-MM-DD
  hour: number; // 0..23
}

export interface SmartReminderEstimate {
  effectiveHour: number;
  sampleDays: number;
  isLearned: boolean;
}

/**
 * Maps reading hours into the quiet-hour safe notification window (08:00-22:00).
 * Late-night reading (23:00-04:59) maps to 22:00 instead of early morning.
 */
export function normalizeHourForQuietWindow(hour: number): number {
  const normalized = ((Math.trunc(hour) % 24) + 24) % 24;
  if (normalized <= 4 || normalized === 23) return AUTO_REMINDER_QUIET_END_HOUR;
  if (normalized <= 7) return AUTO_REMINDER_QUIET_START_HOUR;
  return normalized;
}

/**
 * Mirrors SQL `public.compute_auto_reminder_hour` for deterministic client/test evaluation.
 */
export function computeSmartReminderHour(
  samples: ReadingHourSample[],
  referenceDate: string
): SmartReminderEstimate {
  const recent = samples
    .filter((sample) => {
      if (!Number.isInteger(sample.hour) || sample.hour < 0 || sample.hour > 23)
        return false;
      const ageDays = diffDateStrings(referenceDate, sample.date);
      return ageDays >= 0 && ageDays <= 30;
    })
    .map((sample) => {
      const ageDays = diffDateStrings(referenceDate, sample.date);
      return {
        mappedHour: normalizeHourForQuietWindow(sample.hour),
        recencyWeight: ageDays <= 14 ? 2 : 1,
      };
    });

  const sampleDays = recent.length;
  if (sampleDays < AUTO_REMINDER_MIN_SAMPLES) {
    return {
      effectiveHour: AUTO_REMINDER_FALLBACK_HOUR,
      sampleDays,
      isLearned: false,
    };
  }

  let bestHour = AUTO_REMINDER_FALLBACK_HOUR;
  let bestScore = -1;

  for (
    let h = AUTO_REMINDER_QUIET_START_HOUR;
    h <= AUTO_REMINDER_QUIET_END_HOUR;
    h++
  ) {
    let score = 0;
    for (const item of recent) {
      const dist = Math.abs(item.mappedHour - h);
      if (dist === 0) score += 2 * item.recencyWeight;
      else if (dist === 1) score += 1 * item.recencyWeight;
    }

    const isBetter =
      score > bestScore ||
      (score === bestScore &&
        (Math.abs(h - AUTO_REMINDER_FALLBACK_HOUR) <
          Math.abs(bestHour - AUTO_REMINDER_FALLBACK_HOUR) ||
          (Math.abs(h - AUTO_REMINDER_FALLBACK_HOUR) ===
            Math.abs(bestHour - AUTO_REMINDER_FALLBACK_HOUR) &&
            h > bestHour)));

    if (isBetter) {
      bestScore = score;
      bestHour = h;
    }
  }

  return {
    effectiveHour: bestHour,
    sampleDays,
    isLearned: true,
  };
}
