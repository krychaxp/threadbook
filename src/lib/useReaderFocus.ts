'use client';

import { useEffect, useRef } from 'react';
import { isInHoldBoostZone } from './audiobookTimeline';

// One gesture listener for the reader, regardless of the number of pages.
export function useReaderFocus(readerKey: string | null) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !readerKey) return;

    let press: { pointerId: number; x: number; y: number } | null = null;
    let timer: number | undefined;
    let suppressTapUntil = 0;

    const reset = () => {
      window.clearTimeout(timer);
      press = null;
      if (suppressTapUntil === Infinity) suppressTapUntil = Date.now() + 500;
      delete root.dataset.readerFocus;
    };
    const pageAt = (target: EventTarget | null) =>
      target instanceof Element ? target.closest('[data-reader-page]') : null;

    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      reset();
      const page = pageAt(event.target);
      const pageBounds = page?.getBoundingClientRect();
      const holdBounds =
        pageBounds && pageBounds.width > 0
          ? pageBounds
          : { left: 0, width: window.innerWidth };
      if (
        !event.isPrimary ||
        !page ||
        (event.target instanceof Element &&
          event.target.closest(
            'button, a, input, textarea, select, [contenteditable], [data-audiobook-scrubber]'
          )) ||
        (document.documentElement.dataset.audiobookPlaying === 'true' &&
          isInHoldBoostZone(event.clientX, holdBounds)) ||
        document.querySelector('dialog[open]')
      )
        return;

      press = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
      timer = window.setTimeout(() => {
        root.dataset.readerFocus = 'true';
        suppressTapUntil = Infinity;
      }, 400);
    };
    const onMove = (event: PointerEvent) => {
      if (
        press &&
        event.pointerId === press.pointerId &&
        Math.hypot(event.clientX - press.x, event.clientY - press.y) > 12
      ) {
        reset();
      }
    };
    const onEnd = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      reset();
    };
    const onContextMenu = (event: Event) => {
      if (pageAt(event.target) && (press || Date.now() < suppressTapUntil)) {
        event.preventDefault();
      }
    };
    // A held page must not also trigger the existing double-tap read action.
    const onTap = (event: Event) => {
      if (pageAt(event.target) && Date.now() < suppressTapUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    root.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    root.addEventListener('contextmenu', onContextMenu);
    root.addEventListener('touchend', onTap, true);
    root.addEventListener('click', onTap, true);
    root.addEventListener('dblclick', onTap, true);
    window.addEventListener('scroll', reset, true);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);

    return () => {
      reset();
      root.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
      root.removeEventListener('contextmenu', onContextMenu);
      root.removeEventListener('touchend', onTap, true);
      root.removeEventListener('click', onTap, true);
      root.removeEventListener('dblclick', onTap, true);
      window.removeEventListener('scroll', reset, true);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, [readerKey]);

  return rootRef;
}
