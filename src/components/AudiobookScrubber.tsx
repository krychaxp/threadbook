'use client';

import { useRef, type PointerEvent, type RefObject } from 'react';
import { clampFraction } from '../lib/audiobookTimeline';

interface AudiobookScrubberProps {
  unit: 'Strona' | 'Fragment';
  position: number;
  progress: number;
  scrubProgress: number | null;
  fillRef: RefObject<HTMLDivElement | null>;
  thumbRef: RefObject<HTMLDivElement | null>;
  onScrubStart: (fraction: number) => void;
  onScrubMove: (fraction: number) => void;
  onScrubEnd: (fraction: number) => void;
  onScrubCancel: () => void;
  onStepSeek: (fraction: number) => void;
}

export function AudiobookScrubber({
  unit,
  position,
  progress,
  scrubProgress,
  fillRef,
  thumbRef,
  onScrubStart,
  onScrubMove,
  onScrubEnd,
  onScrubCancel,
  onStepSeek,
}: AudiobookScrubberProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const activePointerRef = useRef<number | null>(null);
  const dragging = scrubProgress !== null;
  const displayProgress = clampFraction(scrubProgress ?? progress);
  const percent = Math.round(displayProgress * 100);
  const ariaLabel =
    unit === 'Strona'
      ? 'Postęp lektora na stronie'
      : 'Postęp lektora we fragmencie';

  const fractionForClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return displayProgress;
    return clampFraction((clientX - rect.left) / rect.width);
  };

  const handlePointerDown = (event: PointerEvent<HTMLInputElement>) => {
    if (!event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.stopPropagation();
    activePointerRef.current = event.pointerId;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not have an active browser pointer.
    }
    onScrubStart(fractionForClientX(event.clientX));
  };

  const handlePointerMove = (event: PointerEvent<HTMLInputElement>) => {
    if (activePointerRef.current !== event.pointerId) return;
    event.stopPropagation();
    onScrubMove(fractionForClientX(event.clientX));
  };

  const handlePointerUp = (event: PointerEvent<HTMLInputElement>) => {
    if (activePointerRef.current !== event.pointerId) return;
    event.stopPropagation();
    activePointerRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore pointer capture release errors on synthetic events.
    }
    onScrubEnd(fractionForClientX(event.clientX));
  };

  const handlePointerCancel = (event: PointerEvent<HTMLInputElement>) => {
    if (activePointerRef.current !== event.pointerId) return;
    activePointerRef.current = null;
    onScrubCancel();
  };

  return (
    <div
      data-reader-chrome
      data-audiobook-scrubber
      className="pointer-events-none fixed inset-x-0 bottom-[var(--bottom-nav-height)] z-20 mx-auto w-full max-w-2xl"
    >
      {dragging && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-8 left-1/2 -translate-x-1/2 rounded-full bg-zinc-900/90 px-3 py-1 text-xs font-semibold whitespace-nowrap text-white tabular-nums shadow-md dark:bg-zinc-100/95 dark:text-zinc-900"
        >
          {unit} {position} · {percent}%
        </div>
      )}
      <div className="group pointer-events-auto relative flex h-7 w-full items-end px-3 pb-1.5 select-none sm:px-4">
        <div
          ref={trackRef}
          aria-hidden="true"
          className={`relative w-full rounded-full bg-zinc-900/20 shadow-xs transition-[height] group-has-[input:focus-visible]:ring-2 group-has-[input:focus-visible]:ring-blue-500 group-has-[input:focus-visible]:ring-offset-2 dark:bg-white/25 dark:group-has-[input:focus-visible]:ring-offset-zinc-950 ${
            dragging
              ? 'h-2'
              : 'h-1 group-hover:h-1.5 group-has-[input:focus-visible]:h-1.5'
          }`}
        >
          <div
            ref={fillRef}
            className="absolute inset-y-0 left-0 w-full origin-left rounded-full bg-blue-600 dark:bg-blue-400"
            style={{ transform: `scaleX(${displayProgress})` }}
          />
          <div
            ref={thumbRef}
            className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-600 shadow-sm ring-2 ring-white transition-[width,height] dark:bg-blue-400 dark:ring-zinc-950 ${
              dragging
                ? 'size-4'
                : 'size-2.5 group-hover:size-3.5 group-has-[input:focus-visible]:size-3.5'
            }`}
            style={{ left: `${displayProgress * 100}%` }}
          />
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={percent}
          aria-label={ariaLabel}
          aria-valuetext={`${unit} ${position}, ${percent}%`}
          data-scrubbing={dragging ? 'true' : 'false'}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onChange={(event) => {
            // Pointer scrubbing commits via pointerup; keyboard/AT changes seek directly.
            if (activePointerRef.current !== null) return;
            onStepSeek(Number(event.currentTarget.value) / 100);
          }}
          className="absolute inset-0 h-full w-full cursor-pointer touch-none opacity-0"
        />
      </div>
    </div>
  );
}
