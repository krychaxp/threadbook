import { describe, expect, it } from 'vitest';
import { buildReminderNotification } from '../lib/pushMessages';

describe('push reminder message builder', () => {
  it('truncates long titles and encodes deep-link URLs with root fallback', () => {
    const longTitle =
      'Bardzo długi tytuł książki przekraczający limit pięćdziesięciu znaków na powiadomieniu';
    const withBook = buildReminderNotification({
      currentStreak: 0,
      daysInactive: 14,
      lastBookId: 'book/9?a=1',
      lastBookTitle: longTitle,
    });

    const quoted = withBook.body.match(/„([^”]+)”/)?.[1];
    expect(quoted).toBeDefined();
    expect(quoted!.length).toBeLessThanOrEqual(48);
    expect(quoted!.endsWith('…')).toBe(true);
    expect(withBook.url).toBe('/#book=book%2F9%3Fa%3D1');

    const withoutBook = buildReminderNotification({
      currentStreak: 0,
      daysInactive: 4,
      lastBookId: null,
      lastBookTitle: null,
    });
    expect(withoutBook.url).toBe('/');
  });
});
