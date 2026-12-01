import { describe, expect, it } from 'vitest';
import {
  AUTO_REMINDER_FALLBACK_HOUR,
  computeSmartReminderHour,
  normalizeHourForQuietWindow,
} from '../lib/smartReminder';

describe('smart adaptive reminder hour', () => {
  it('maps late-night reading to 22:00 and pre-dawn reading to 08:00', () => {
    expect(normalizeHourForQuietWindow(23)).toBe(22);
    expect(normalizeHourForQuietWindow(0)).toBe(22);
    expect(normalizeHourForQuietWindow(2)).toBe(22);
    expect(normalizeHourForQuietWindow(4)).toBe(22);
    expect(normalizeHourForQuietWindow(5)).toBe(8);
    expect(normalizeHourForQuietWindow(7)).toBe(8);
    expect(normalizeHourForQuietWindow(8)).toBe(8);
    expect(normalizeHourForQuietWindow(19)).toBe(19);
    expect(normalizeHourForQuietWindow(22)).toBe(22);
  });

  it('falls back to 20:00 during cold start when fewer than 3 recent days are recorded', () => {
    const result = computeSmartReminderHour(
      [
        { date: '2026-11-20', hour: 9 },
        { date: '2026-11-21', hour: 9 },
      ],
      '2026-11-21'
    );

    expect(result).toEqual({
      effectiveHour: AUTO_REMINDER_FALLBACK_HOUR,
      sampleDays: 2,
      isLearned: false,
    });
  });

  it('picks the dominant cluster instead of a dead midpoint for bimodal reading habits', () => {
    const result = computeSmartReminderHour(
      [
        { date: '2026-11-15', hour: 8 },
        { date: '2026-11-16', hour: 8 },
        { date: '2026-11-17', hour: 21 },
        { date: '2026-11-18', hour: 21 },
        { date: '2026-11-19', hour: 22 },
        { date: '2026-11-20', hour: 21 },
      ],
      '2026-11-21'
    );

    expect(result.isLearned).toBe(true);
    expect(result.effectiveHour).toBe(21);
    expect(result.sampleDays).toBe(6);
  });

  it('prioritizes recent 14-day habit shifts over older 15-30 day sessions and ignores >30 days', () => {
    const result = computeSmartReminderHour(
      [
        // Ignored (> 30 days old)
        { date: '2026-10-01', hour: 9 },
        { date: '2026-10-02', hour: 9 },
        { date: '2026-10-03', hour: 9 },
        // Older 15-30 days (weight 1 each)
        { date: '2026-10-25', hour: 10 },
        { date: '2026-10-26', hour: 10 },
        { date: '2026-10-27', hour: 10 },
        // Recent 14 days (weight 2 each)
        { date: '2026-11-18', hour: 18 },
        { date: '2026-11-19', hour: 18 },
      ],
      '2026-11-21'
    );

    expect(result.sampleDays).toBe(5);
    expect(result.isLearned).toBe(true);
    expect(result.effectiveHour).toBe(18);
  });

  it('respects quiet hours for night-owl readers by scheduling at 22:00', () => {
    const result = computeSmartReminderHour(
      [
        { date: '2026-11-18', hour: 0 },
        { date: '2026-11-19', hour: 1 },
        { date: '2026-11-20', hour: 23 },
      ],
      '2026-11-21'
    );

    expect(result.isLearned).toBe(true);
    expect(result.effectiveHour).toBe(22);
  });
});
