'use client';

export interface ReadSegment {
  start: number;
  count: number;
}

export function computeReadSegments(
  items: ReadonlyArray<{ isRead: boolean }>
): ReadSegment[] {
  const segments: ReadSegment[] = [];
  let currentStart = -1;

  for (let i = 0; i < items.length; i++) {
    if (items[i].isRead) {
      if (currentStart === -1) {
        currentStart = i;
      }
    } else if (currentStart !== -1) {
      segments.push({ start: currentStart, count: i - currentStart });
      currentStart = -1;
    }
  }

  if (currentStart !== -1) {
    segments.push({
      start: currentStart,
      count: items.length - currentStart,
    });
  }

  return segments;
}

interface ReadingProgressBarProps {
  items: ReadonlyArray<{ isRead: boolean }>;
  className?: string;
}

export function ReadingProgressBar({
  items,
  className,
}: ReadingProgressBarProps) {
  const total = items.length;
  if (total === 0) return null;

  const segments = computeReadSegments(items);
  const readCount = segments.reduce((sum, seg) => sum + seg.count, 0);
  const pct = Math.round((readCount / total) * 100);

  return (
    <div
      data-reader-chrome
      className={`pointer-events-none w-full bg-[var(--reader-surface)] px-3 py-2 sm:px-4 ${className ?? ''}`}
    >
      <progress
        aria-label="Postęp czytania"
        value={readCount}
        max={total}
        className="sr-only"
      >
        {readCount} z {total} ({pct}%)
      </progress>
      <div
        aria-hidden="true"
        className="relative h-2 w-full overflow-hidden rounded-full bg-[var(--reader-border)]"
      >
        {segments.map((seg) => (
          <div
            key={seg.start}
            data-testid="reading-progress-segment"
            className="absolute inset-y-0 bg-emerald-500 duration-300 motion-safe:transition-[left,width]"
            style={{
              left: `${(seg.start / total) * 100}%`,
              width: `${(seg.count / total) * 100}%`,
              minWidth: '2px',
            }}
          />
        ))}
      </div>
    </div>
  );
}
