import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

export interface PdfSessionHandle {
  doc: PDFDocumentProxy;
  destroy: () => Promise<void>;
}

export async function openPdfDocumentFromBlob(
  blob: Blob
): Promise<PdfSessionHandle> {
  const pdfjsLib = await import('pdfjs-dist');
  if (typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;
  return {
    doc,
    destroy: () => loadingTask.destroy(),
  };
}

export interface RenderedPageDimensions {
  width: number;
  height: number;
}

export function renderPdfPageToCanvas(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  cssWidth: number,
  signal?: AbortSignal,
  maxCssHeight?: number
): Promise<RenderedPageDimensions> {
  let activeRenderTask: RenderTask | null = null;
  let cancelled = false;

  const onAbort = () => {
    cancelled = true;
    activeRenderTask?.cancel();
  };

  if (signal) {
    if (signal.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  return (async () => {
    try {
      const page = await pdf.getPage(pageNumber);
      if (cancelled) {
        page.cleanup();
        throw new DOMException('Aborted', 'AbortError');
      }

      const baseViewport = page.getViewport({ scale: 1 });
      const targetCssWidth = Math.max(200, cssWidth);
      const widthScale = targetCssWidth / baseViewport.width;
      const heightScale =
        maxCssHeight && maxCssHeight > 0
          ? maxCssHeight / baseViewport.height
          : Infinity;
      const fitScale = Math.min(widthScale, heightScale);

      const fittedCssWidth = Math.max(
        120,
        Math.floor(baseViewport.width * fitScale)
      );
      const fittedCssHeight = Math.max(
        120,
        Math.floor(baseViewport.height * fitScale)
      );

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: fitScale * dpr });

      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.style.width = `${fittedCssWidth}px`;
      canvas.style.height = `${fittedCssHeight}px`;

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        page.cleanup();
        throw new Error('Brak kontekstu 2D do wyrenderowania strony PDF.');
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      activeRenderTask = page.render({
        canvas,
        canvasContext: ctx,
        viewport,
      });

      await activeRenderTask.promise;
      page.cleanup();

      return {
        width: fittedCssWidth,
        height: fittedCssHeight,
      };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  })();
}
