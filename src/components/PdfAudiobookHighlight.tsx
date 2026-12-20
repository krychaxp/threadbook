'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, TextLayer } from 'pdfjs-dist';
import type { AudiobookTextRange } from '../lib/localAudiobook';
import { readPdfNarration } from '../lib/pdfNarration';

type TextRun = AudiobookTextRange & { node: Text };
type HighlightBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export function PdfAudiobookHighlight({
  pdfDoc,
  pageNumber,
  range,
  onReadAt,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  range: AudiobookTextRange;
  onReadAt?: (offset: number) => void;
}) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [runs, setRuns] = useState<TextRun[]>([]);
  const [boxes, setBoxes] = useState<HighlightBox[]>([]);

  useEffect(() => {
    const overlay = overlayRef.current;
    const container = textLayerRef.current;
    if (!overlay || !container) return;
    const controller = new AbortController();
    let layer: TextLayer | undefined;

    const buildTextLayer = async () => {
      const [page, pdfjs] = await Promise.all([
        pdfDoc.getPage(pageNumber),
        import('pdfjs-dist'),
      ]);
      controller.signal.throwIfAborted();
      const [content, narration] = await Promise.all([
        page.getTextContent(),
        readPdfNarration(pdfDoc, pageNumber),
      ]);
      controller.signal.throwIfAborted();
      const base = page.getViewport({ scale: 1 });
      const scale = overlay.getBoundingClientRect().width / base.width;
      if (!scale) return;
      const viewport = page.getViewport({ scale });
      container.style.setProperty(
        '--total-scale-factor',
        String(viewport.scale * viewport.userUnit)
      );
      layer = new pdfjs.TextLayer({
        textContentSource: content,
        container,
        viewport,
      });
      const rotated = viewport.rotation % 180 !== 0;
      container.style.width = `${rotated ? viewport.height : viewport.width}px`;
      container.style.height = `${rotated ? viewport.width : viewport.height}px`;
      await layer.render();
      controller.signal.throwIfAborted();

      const positions: TextRun[] = [];
      const { textDivs } = layer;
      narration.runs.forEach(({ index, start, end }) => {
        const node = textDivs[index]?.firstChild;
        if (node instanceof Text) {
          positions.push({ node, start, end });
          if (node.parentElement) {
            node.parentElement.style.pointerEvents = 'auto';
            node.parentElement.style.cursor = 'pointer';
            node.parentElement.title = 'Czytaj od tego zdania';
          }
        }
      });
      setRuns(positions);
    };

    void buildTextLayer().catch((error: unknown) => {
      if (!controller.signal.aborted)
        console.warn('Nie udało się podświetlić tekstu PDF.', error);
    });
    return () => {
      controller.abort();
      layer?.cancel();
      container.replaceChildren();
    };
  }, [pageNumber, pdfDoc]);

  const callback = useRef(onReadAt);
  useLayoutEffect(() => {
    callback.current = onReadAt;
  }, [onReadAt]);

  useEffect(() => {
    const layer = textLayerRef.current;
    if (!layer || !runs.length) return;
    let timer: number | undefined;
    const cancel = () => window.clearTimeout(timer);
    const select = (event: MouseEvent) => {
      cancel();
      if (event.detail > 1) return;
      const run = runs.find((item) => item.node.parentElement === event.target);
      if (!run) return;
      // Use glyph bounds instead of assuming a fixed width font.
      const glyph = document.createRange();
      for (let i = 0; i < run.node.length; i++) {
        glyph.setStart(run.node, i);
        glyph.setEnd(run.node, i + 1);
        const box = glyph.getBoundingClientRect();
        if (
          event.clientX >= box.left &&
          event.clientX <= box.right &&
          event.clientY >= box.top &&
          event.clientY <= box.bottom
        ) {
          timer = window.setTimeout(
            () => callback.current?.(run.start + i),
            310
          );
          return;
        }
      }
    };
    layer.addEventListener('click', select);
    layer.addEventListener('pointerdown', cancel);
    return () => {
      cancel();
      layer.removeEventListener('click', select);
      layer.removeEventListener('pointerdown', cancel);
    };
  }, [runs]);

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !runs.length) return;
    const bounds = overlay.getBoundingClientRect();
    const textRange = document.createRange();
    const nextBoxes: HighlightBox[] = [];
    for (const run of runs) {
      const start = Math.max(range.start, run.start) - run.start;
      const end = Math.min(range.end, run.end) - run.start;
      if (start >= end) continue;
      textRange.setStart(run.node, start);
      textRange.setEnd(run.node, end);
      for (const rect of textRange.getClientRects()) {
        if (rect.width > 0 && rect.height > 0) {
          nextBoxes.push({
            left: rect.left - bounds.left,
            top: rect.top - bounds.top,
            width: rect.width,
            height: rect.height,
          });
        }
      }
    }
    setBoxes(nextBoxes);
  }, [range.start, range.end, runs]);

  return (
    <div
      ref={overlayRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 select-none"
    >
      <div ref={textLayerRef} className="pdf-audiobook-text-layer" />
      {boxes.map((box, index) => (
        <span
          key={index}
          data-audiobook-highlight
          className="absolute rounded-sm bg-amber-400/40"
          style={box}
        />
      ))}
    </div>
  );
}
