export interface AudiobookTimelineSegment {
  startFraction: number;
  endFraction: number;
}

export interface AudiobookTimeline {
  segments: AudiobookTimelineSegment[];
  totalWeight: number;
}

export interface TimelineTarget {
  chunkIndex: number;
  offsetFraction: number;
}

export const HOLD_BOOST_ZONE_START = 0.65;

export function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function buildAudiobookTimeline(
  chunks: ReadonlyArray<{ text: string }>
): AudiobookTimeline {
  if (!chunks.length) return { segments: [], totalWeight: 0 };
  const weights = chunks.map((chunk) => Math.max(1, chunk.text.trim().length));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = 0;
  const segments = weights.map((weight, index) => {
    const startFraction = cursor / totalWeight;
    cursor += weight;
    const endFraction = index === weights.length - 1 ? 1 : cursor / totalWeight;
    return { startFraction, endFraction };
  });
  return { segments, totalWeight };
}

export function progressForClip(
  timeline: AudiobookTimeline,
  chunkIndex: number,
  clipFraction: number
): number {
  const segment = timeline.segments[chunkIndex];
  if (!segment) return 0;
  const clamped = clampFraction(clipFraction);
  return (
    segment.startFraction +
    (segment.endFraction - segment.startFraction) * clamped
  );
}

export function locateTimelinePosition(
  timeline: AudiobookTimeline,
  fraction: number
): TimelineTarget {
  const { segments } = timeline;
  if (!segments.length) return { chunkIndex: 0, offsetFraction: 0 };
  const clamped = clampFraction(fraction);
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    const isLast = index === segments.length - 1;
    if (clamped < segment.endFraction || isLast) {
      const span = Math.max(1e-6, segment.endFraction - segment.startFraction);
      const rawOffset = clampFraction((clamped - segment.startFraction) / span);
      const maxOffset = isLast ? 0.95 : 0.99;
      return {
        chunkIndex: index,
        offsetFraction: Math.min(rawOffset, maxOffset),
      };
    }
  }
  return { chunkIndex: segments.length - 1, offsetFraction: 0.95 };
}

export function boostedAudiobookRate(baseRate: number): number {
  const doubled = Math.round(baseRate * 2 * 100) / 100;
  return Math.min(4, Math.max(2, doubled));
}

export function isInHoldBoostZone(
  clientX: number,
  bounds: { left: number; width: number }
): boolean {
  return (
    bounds.width > 0 &&
    clientX >= bounds.left + bounds.width * HOLD_BOOST_ZONE_START
  );
}
