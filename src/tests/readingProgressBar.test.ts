import { describe, expect, it } from 'vitest';
import { computeReadSegments } from '../components/ReadingProgressBar';

describe('computeReadSegments', () => {
  it('merges contiguous read parts and preserves unread gaps', () => {
    const segments = computeReadSegments([
      { isRead: true },
      { isRead: true },
      { isRead: false },
      { isRead: true },
      { isRead: false },
      { isRead: false },
      { isRead: true },
      { isRead: true },
      { isRead: true },
      { isRead: false },
    ]);

    expect(segments).toEqual([
      { start: 0, count: 2 },
      { start: 3, count: 1 },
      { start: 6, count: 3 },
    ]);
  });
});
