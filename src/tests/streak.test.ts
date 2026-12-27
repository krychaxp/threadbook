import { describe, expect, it } from 'vitest';
import { calculateStreakSummary, getLocalDateString } from '../lib/streak';
import type { ReadingActivityDay } from '../types/book';

describe('reading streak logic', () => {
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
      { date: '2026-11-20', pagesRead: 0, postsRead: 3, goalMet: false },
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

  it('handles timezone date boundaries across UTC midnight', () => {
    const utcLate = new Date('2026-05-10T23:30:00Z');
    expect(getLocalDateString(utcLate, 'Europe/Warsaw')).toBe('2026-05-11');
    expect(getLocalDateString(utcLate, 'UTC')).toBe('2026-05-10');
  });
});
