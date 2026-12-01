import { formatStreakDaysLabel } from './streak';

export type ReminderKind = 'primary' | 'rescue';

export interface ReminderCandidateInput {
  currentStreak: number;
  daysInactive: number;
  lastBookId: string | null;
  lastBookTitle: string | null;
  reminderKind?: ReminderKind;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

function truncateTitle(title: string, maxLen = 48): string {
  const clean = title.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function buildReminderNotification(
  candidate: ReminderCandidateInput
): PushNotificationPayload {
  const url = candidate.lastBookId
    ? `/#book=${encodeURIComponent(candidate.lastBookId)}`
    : '/';
  const bookLabel = candidate.lastBookTitle?.trim()
    ? `„${truncateTitle(candidate.lastBookTitle)}”`
    : null;

  if (candidate.reminderKind === 'rescue') {
    const streakAtRisk = candidate.currentStreak >= 1;
    return {
      title: streakAtRisk
        ? `⏰ Ostatnia szansa! Seria (${formatStreakDaysLabel(candidate.currentStreak)}) wygaśnie o północy`
        : '📖 Czas na dzisiejszą stronę',
      body: bookLabel
        ? `Do północy przeczytaj 1 stronę ${bookLabel} lub 3 posty, aby zaliczyć dzisiejszy cel.`
        : 'Do północy przeczytaj 1 stronę lub 3 posty, aby zaliczyć dzisiejszy cel.',
      url,
      tag: 'threadbook-streak-rescue',
    };
  }

  // Priority 1: Active streak at risk (read yesterday, not yet today)
  if (candidate.currentStreak >= 1 && candidate.daysInactive <= 1) {
    const streakText = formatStreakDaysLabel(candidate.currentStreak);
    return {
      title: `🔥 Nie strać serii (${streakText})!`,
      body: bookLabel
        ? `Przeczytaj choć 1 stronę ${bookLabel}, aby przedłużyć serię.`
        : 'Przeczytaj dziś choć 1 stronę lub 3 posty, aby utrzymać serię.',
      url,
      tag: 'threadbook-daily-reminder',
    };
  }

  // Priority 2: Gentle reactivation after 2–7 days
  if (candidate.daysInactive <= 7) {
    return {
      title: '📖 Czas na jedną stronę',
      body: bookLabel
        ? `${bookLabel} czeka na Ciebie. Wystarczy jedna strona, żeby rozpocząć nową serię.`
        : 'Wystarczy przeczytać 1 stronę lub 3 posty, żeby zacząć nową serię czytania.',
      url,
      tag: 'threadbook-daily-reminder',
    };
  }

  // Priority 3: Weekly gentle nudge (8–30 days inactive)
  return {
    title: 'Wróć do czytania w ThreadBook',
    body: bookLabel
      ? `Minęło kilka dni — zajrzyj na jedną stronę do ${bookLabel}.`
      : 'Zajrzyj na chwilę do swojej biblioteki i przeczytaj choć jedną stronę.',
    url,
    tag: 'threadbook-daily-reminder',
  };
}
