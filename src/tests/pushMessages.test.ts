import { describe, expect, it } from 'vitest';
import { buildReminderNotification } from '../lib/pushMessages';

describe('push reminder message builder', () => {
  it('builds urgent streak-saving reminder when user has an active streak from yesterday', () => {
    const msg = buildReminderNotification({
      currentStreak: 5,
      daysInactive: 1,
      lastBookId: 'book-123',
      lastBookTitle: 'Atomowe nawyki',
    });

    expect(msg.title).toContain('5 dni');
    expect(msg.body).toContain('Atomowe nawyki');
    expect(msg.url).toBe('/#book=book-123');
    expect(msg.tag).toBe('threadbook-daily-reminder');
  });

  it('builds gentle reactivation copy after 2-7 inactive days and falls back to root URL without books', () => {
    const msg = buildReminderNotification({
      currentStreak: 0,
      daysInactive: 4,
      lastBookId: null,
      lastBookTitle: null,
    });

    expect(msg.title).toContain('jedną stronę');
    expect(msg.body).toContain('1 stronę lub 3 posty');
    expect(msg.url).toBe('/');
  });

  it('builds weekly nudge copy for 8-30 inactive days and truncates very long titles', () => {
    const longTitle =
      'Bardzo długi tytuł książki przekraczający limit pięćdziesięciu znaków na powiadomieniu';
    const msg = buildReminderNotification({
      currentStreak: 0,
      daysInactive: 14,
      lastBookId: 'book-9',
      lastBookTitle: longTitle,
    });

    expect(msg.title).toContain('ThreadBook');
    expect(msg.body).toContain('…');
    expect(msg.url).toBe('/#book=book-9');
  });

  it('mentions the midnight deadline in the 23:00 streak reminder', () => {
    const msg = buildReminderNotification({
      currentStreak: 7,
      daysInactive: 1,
      lastBookId: 'book-42',
      lastBookTitle: 'Solaris',
      reminderKind: 'rescue',
    });

    expect(msg.title).toContain('Ostatnia szansa');
    expect(msg.title).toContain('7 dni');
    expect(msg.body).toContain('Solaris');
    expect(msg.body).toContain('Do północy');
    expect(msg.url).toBe('/#book=book-42');
    expect(msg.tag).toBe('threadbook-streak-rescue');
  });

  it('reminds the user about their daily goal even without a streak', () => {
    const msg = buildReminderNotification({
      currentStreak: 0,
      daysInactive: 40,
      lastBookId: null,
      lastBookTitle: null,
      reminderKind: 'rescue',
    });

    expect(msg.title).toContain('dzisiejszą stronę');
    expect(msg.body).toContain('1 stronę lub 3 posty');
    expect(msg.url).toBe('/');
  });
});
