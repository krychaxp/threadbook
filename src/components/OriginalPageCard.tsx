'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { CheckCheck, Loader2 } from 'lucide-react';
import type { OriginalPage, PdfScrollDirection } from '../types/book';
import { setOriginalPageReadStatus } from '../db/database';
import {
  captureCanvasPreview,
  writeResumePagePreview,
  type ResumePagePreview,
} from '../db/resumeCache';
import { renderPdfPageToCanvas } from '../lib/pdfPageRenderer';
import type { AudiobookTextRange } from '../lib/localAudiobook';
import { PdfAudiobookHighlight } from './PdfAudiobookHighlight';

interface OriginalPageCardProps {
  page: OriginalPage;
  pdfDoc: PDFDocumentProxy | null;
  invertPages: boolean;
  isHighlighted: boolean;
  onReadAt?: (offset: number) => void;
  audiobookHighlight?: AudiobookTextRange | null;
  isActiveSlide?: boolean;
  scrollDirection?: PdfScrollDirection;
  initialPreview?: ResumePagePreview | null;
  registerPageRef: (pageNumber: number, el: HTMLElement | null) => void;
}

export function OriginalPageCard({
  page,
  pdfDoc,
  invertPages,
  isHighlighted,
  audiobookHighlight,
  onReadAt,
  isActiveSlide = false,
  scrollDirection = 'vertical',
  initialPreview = null,
  registerPageRef,
}: OriginalPageCardProps) {
  const articleRef = useRef<HTMLElement | null>(null);
  const viewportBoxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isNearViewport, setIsNearViewport] = useState(isActiveSlide);
  const [boxSize, setBoxSize] = useState({ width: 0, height: 0 });
  const [renderState, setRenderState] = useState<'idle' | 'rendering' | 'done'>(
    'idle'
  );
  const [renderError, setRenderError] = useState<string | null>(null);
  const [readBurst, setReadBurst] = useState(false);
  const readPendingRef = useRef(false);
  const burstTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    time: number;
  } | null>(null);
  const lastTapRef = useRef<{ x: number; y: number; time: number } | null>(
    null
  );
  const lastTouchDoubleTapRef = useRef(-Infinity);

  useEffect(() => {
    return () => {
      if (burstTimerRef.current !== null) {
        window.clearTimeout(burstTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isActiveSlide || renderState !== 'done') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const savePreview = () => {
      const captured = captureCanvasPreview(canvas);
      if (captured) {
        writeResumePagePreview({
          bookId: page.bookId,
          pageNumber: page.pageNumber,
          dataUrl: captured.dataUrl,
          width: captured.width,
          height: captured.height,
        });
      }
    };
    const timer = window.setTimeout(savePreview, 150);
    const onHide = () => {
      if (document.visibilityState === 'hidden') savePreview();
    };
    window.addEventListener('pagehide', savePreview);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', savePreview);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [isActiveSlide, renderState, page.bookId, page.pageNumber]);

  // Track proximity to viewport so only visible + adjacent pages stay rendered
  useEffect(() => {
    const el = articleRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setIsNearViewport(entry.isIntersecting);
        }
      },
      {
        rootMargin:
          scrollDirection === 'horizontal' ? '0px 1400px' : '1400px 0px',
      }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [scrollDirection]);

  // Measure available width & height inside this full-viewport slide
  useEffect(() => {
    const el = viewportBoxRef.current;
    if (!el) return;

    const updateSize = () => {
      const nextWidth = Math.floor(el.clientWidth);
      const nextHeight = Math.floor(el.clientHeight);
      if (nextWidth > 0 && nextHeight > 0) {
        setBoxSize((prev) =>
          prev.width === nextWidth && prev.height === nextHeight
            ? prev
            : { width: nextWidth, height: nextHeight }
        );
      }
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Render PDF page onto canvas scaled to fit inside both width and height
  useEffect(() => {
    const canvas = canvasRef.current;
    if (
      !isNearViewport ||
      !pdfDoc ||
      boxSize.width <= 0 ||
      boxSize.height <= 0
    ) {
      return;
    }
    if (!canvas) return;

    const controller = new AbortController();
    setRenderState('rendering');
    setRenderError(null);

    void renderPdfPageToCanvas(
      pdfDoc,
      page.pageNumber,
      canvas,
      Math.max(180, boxSize.width - 2),
      controller.signal,
      Math.max(180, boxSize.height - 2)
    )
      .then(() => {
        if (!controller.signal.aborted) {
          setRenderState('done');
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (
          err &&
          typeof err === 'object' &&
          'name' in err &&
          err.name === 'RenderingCancelledException'
        ) {
          return;
        }
        if (!controller.signal.aborted) {
          setRenderError('Nie udało się wyrenderować tej strony.');
          setRenderState('idle');
        }
      });

    return () => {
      controller.abort();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [isNearViewport, pdfDoc, page.pageNumber, boxSize.width, boxSize.height]);

  const handleLike = async () => {
    // A double tap only marks as read; the check button in the bottom bar can undo it.
    if (page.isRead || readPendingRef.current) return;
    readPendingRef.current = true;
    try {
      await setOriginalPageReadStatus(page.id, true);
      setReadBurst(true);
      if (burstTimerRef.current !== null) {
        window.clearTimeout(burstTimerRef.current);
      }
      burstTimerRef.current = window.setTimeout(() => setReadBurst(false), 680);
    } catch {
      // Persistence errors are shown by the reader's shared error handler.
    } finally {
      readPendingRef.current = false;
    }
  };

  const cancelTouchTap = () => {
    touchStartRef.current = null;
    lastTapRef.current = null;
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') return;
    if (!event.isPrimary) {
      cancelTouchTap();
      return;
    }
    touchStartRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    if (
      start &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12
    ) {
      cancelTouchTap();
    }
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') return;
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (
      !start ||
      event.pointerId !== start.pointerId ||
      event.timeStamp - start.time > 350 ||
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12
    ) {
      lastTapRef.current = null;
      return;
    }

    const previous = lastTapRef.current;
    if (
      previous &&
      event.timeStamp - previous.time <= 300 &&
      Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 24
    ) {
      lastTapRef.current = null;
      // Touch browsers can also emit dblclick after the second pointerup.
      lastTouchDoubleTapRef.current = event.timeStamp;
      void handleLike();
    } else {
      lastTapRef.current = {
        x: event.clientX,
        y: event.clientY,
        time: event.timeStamp,
      };
    }
  };

  const dividerBorderClass =
    scrollDirection === 'horizontal'
      ? 'border-r border-[var(--reader-border)]'
      : 'border-b border-[var(--reader-border)]';

  const pageFilterClass = invertPages ? 'invert' : '';

  return (
    <article
      ref={(el) => {
        articleRef.current = el;
        registerPageRef(page.pageNumber, el);
      }}
      tabIndex={-1}
      data-page-id={page.id}
      data-page-number={page.pageNumber}
      data-is-read={page.isRead ? 'true' : 'false'}
      className={`relative flex h-full w-full shrink-0 snap-start snap-always flex-col p-1.5 transition-colors sm:p-2.5 ${dividerBorderClass} ${
        isHighlighted ? 'animate-focus-ring bg-blue-500/5' : ''
      }`}
    >
      {/* Rendered PDF Page fitted inside 100% of available slide area */}
      <div
        ref={viewportBoxRef}
        data-reader-page
        onDoubleClick={(event) => {
          if (event.timeStamp - lastTouchDoubleTapRef.current < 500) return;
          void handleLike();
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={cancelTouchTap}
        title="Kliknij dwukrotnie, aby oznaczyć stronę jako przeczytaną"
        className="relative flex min-h-0 flex-1 touch-manipulation items-center justify-center"
      >
        <div
          className={`relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-2xl border border-[var(--reader-border)] bg-white shadow-sm ${
            page.isRead ? 'opacity-90 hover:opacity-100' : ''
          }`}
        >
          {(renderState !== 'done' || !isNearViewport) &&
            !renderError &&
            (initialPreview ? (
              <img
                src={initialPreview.dataUrl}
                alt={`Strona ${page.pageNumber}`}
                style={{
                  width: `${initialPreview.width}px`,
                  height: `${initialPreview.height}px`,
                }}
                className={`block max-h-full max-w-full object-contain ${pageFilterClass}`}
              />
            ) : (
              <div className="flex h-64 w-48 flex-col items-center justify-center gap-2 bg-[var(--reader-surface-muted)] text-[var(--reader-text-muted)] sm:h-96 sm:w-72">
                <Loader2 className="h-5 w-5 motion-safe:animate-spin" />
                <span className="text-xs">
                  Renderowanie strony {page.pageNumber}...
                </span>
              </div>
            ))}

          {renderError && (
            <div className="flex h-64 w-56 items-center justify-center bg-red-500/5 p-6 text-center text-xs text-red-500">
              {renderError}
            </div>
          )}

          <canvas
            ref={canvasRef}
            className={`${
              renderState === 'done' && isNearViewport ? 'block' : 'hidden'
            } ${pageFilterClass}`}
          />
          {audiobookHighlight &&
            pdfDoc &&
            renderState === 'done' &&
            isNearViewport && (
              <PdfAudiobookHighlight
                key={`${boxSize.width}:${boxSize.height}`}
                pdfDoc={pdfDoc}
                pageNumber={page.pageNumber}
                range={audiobookHighlight}
                onReadAt={onReadAt}
              />
            )}
        </div>
        {readBurst && (
          <div
            data-reader-chrome
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
          >
            <div className="animate-pop-check flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg">
              <CheckCheck className="h-9 w-9" />
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
