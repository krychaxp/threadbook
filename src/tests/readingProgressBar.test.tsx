import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeReadSegments,
  ReadingProgressBar,
} from '../components/ReadingProgressBar';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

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

  it('returns empty array when nothing is read', () => {
    expect(computeReadSegments([{ isRead: false }, { isRead: false }])).toEqual(
      []
    );
  });
});

describe('ReadingProgressBar', () => {
  it('renders nothing when there are no items', async () => {
    await act(async () => {
      root.render(<ReadingProgressBar items={[]} />);
    });
    expect(container.querySelector('progress')).toBeNull();
  });

  it('renders green segments at exact positions of read items', async () => {
    const items = [
      { isRead: true },
      { isRead: false },
      { isRead: true },
      { isRead: true },
    ];

    await act(async () => {
      root.render(<ReadingProgressBar items={items} />);
    });

    const bar = container.querySelector('progress');
    expect(bar?.getAttribute('aria-label')).toBe('Postęp czytania');
    expect(bar?.getAttribute('max')).toBe('4');
    expect(bar?.getAttribute('value')).toBe('3');
    expect(bar?.textContent).toBe('3 z 4 (75%)');

    const segments = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-testid="reading-progress-segment"]'
      )
    );
    expect(segments).toHaveLength(2);
    expect(segments[0].style.left).toBe('0%');
    expect(segments[0].style.width).toBe('25%');
    expect(segments[0].className).toContain('bg-emerald-500');

    expect(segments[1].style.left).toBe('50%');
    expect(segments[1].style.width).toBe('50%');
    expect(segments[1].className).toContain('bg-emerald-500');
  });
});
