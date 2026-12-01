import { describe, expect, it } from 'vitest';
import {
  calculateStreakSummary,
  formatStreakDaysLabel,
  getLocalDateString,
  isDailyGoalMet,
  shiftDateString,
} from '../lib/streak';
import type { ReadingActivityDay } from '../types/book';

describe('reading streak logic', () => {
  it('marks daily goal as met for 1 PDF page or 3 EPUB posts', () => {
    expect(isDailyGoalMet(0, 0)).toBe(false);
    expect(isDailyGoalMet(0, 2)).toBe(false);
    expect(isDailyGoalMet(0, 3)).toBe(true);
    expect(isDailyGoalMet(1, 0)).toBe(true);
  });

  it('computes active streak anchored at today and longest historical streak', () => {
    const days: ReadingActivityDay[] = [
      { date: '2026-02-26', pagesRead: 1, postsRead: 0, goalMet: true },
      { date: '2026-02-27', pagesRead: 2, postsRead: 0, goalMet: true },
      { date: '2026-02-28', pagesRead: 1, postsRead: 0, goalMet: true },
      { date: '2026-03-01', pagesRead: 1, postsRead: 0, goalMet: true },
      // Gap on 2026-03-02
      { date: '2026-03-03', pagesRead: 0, postsRead: 3, goalMet: true },
      { date: '2026-03-04', pagesRead: 1, postsRead: 0, goalMet: true },
    ];

    const summary = calculateStreakSummary(days, '2026-03-04');
    expect(summary.currentStreak).toBe(2);
    expect(summary.longestStreak).toBe(4);
    expect(summary.todayGoalMet).toBe(true);
    expect(summary.isStreakAtRisk).toBe(false);
    expect(summary.totalActiveDays).toBe(6);
    expect(summary.last7Days).toHaveLength(7);
    expect(summary.last7Days[6]).toMatchObject({
      date: '2026-03-04',
      goalMet: true,
      isToday: true,
    });
  });

  it('flags streak as at risk when yesterday was completed but today is not yet', () => {
    const days: ReadingActivityDay[] = [
      { date: '2026-11-19', pagesRead: 1, postsRead: 0, goalMet: true },
      { date: '2026-11-20', pagesRead: 0, postsRead: 4, goalMet: true },
      { date: '2026-11-21', pagesRead: 0, postsRead: 2, goalMet: false },
    ];

    const summary = calculateStreakSummary(days, '2026-11-21');
    expect(summary.currentStreak).toBe(2);
    expect(summary.longestStreak).toBe(2);
    expect(summary.todayGoalMet).toBe(false);
    expect(summary.todayPostsRead).toBe(2);
    expect(summary.isStreakAtRisk).toBe(true);
  });

  it('resets current streak to 0 after missing yesterday and today while preserving longest streak', () => {
    const days: ReadingActivityDay[] = [
      { date: '2026-11-17', pagesRead: 1, postsRead: 0, goalMet: true },
      { date: '2026-11-18', pagesRead: 1, postsRead: 0, goalMet: true },
      { date: '2026-11-19', pagesRead: 1, postsRead: 0, goalMet: true },
    ];

    const summary = calculateStreakSummary(days, '2026-11-21');
    expect(summary.currentStreak).toBe(0);
    expect(summary.longestStreak).toBe(3);
    expect(summary.isStreakAtRisk).toBe(false);
  });

  it('handles timezone date boundaries and leap year date shifting', () => {
    // 23:30 UTC on 2026-05-10 is already 2026-05-11 in Europe/Warsaw (UTC+2)
    const utcLate = new Date('2026-05-10T23:30:00Z');
    expect(getLocalDateString(utcLate, 'Europe/Warsaw')).toBe('2026-05-11');
    expect(getLocalDateString(utcLate, 'UTC')).toBe('2026-05-10');

    expect(shiftDateString('2024-02-28', 1)).toBe('2024-02-29');
    expect(shiftDateString('2024-03-01', -1)).toBe('2024-02-29');
    expect(formatStreakDaysLabel(1)).toBe('1 dzień');
    expect(formatStreakDaysLabel(5)).toBe('5 dni');
  });
});
