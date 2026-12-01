import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { formatMegabytes } from './limits';

if (typeof window !== 'undefined')
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
export interface PdfCompressionResult {
  buffer: ArrayBuffer;
  wasCompressed: boolean;
  originalBytes: number;
  compressedBytes: number;
  rasterized: boolean;
}
const ASCII_ENCODER = new TextEncoder();

/** Rewrite through a PDF parser so cross-reference tables, object streams and
 * dictionary entries remain valid. Unsupported color spaces/masks stay intact. */
export async function compressEmbeddedImages(
  buffer: ArrayBuffer
): Promise<ArrayBuffer | null> {
  try {
    const doc = await PDFDocument.load(buffer);
    if (
      typeof document !== 'undefined' &&
      typeof createImageBitmap !== 'undefined'
    ) {
      for (const [
        reference,
        object,
      ] of doc.context.enumerateIndirectObjects()) {
        if (!(object instanceof PDFRawStream)) continue;
        const dict = object.dict;
        if (
          dict.get(PDFName.of('Subtype')) !== PDFName.of('Image') ||
          dict.get(PDFName.of('Filter')) !== PDFName.of('DCTDecode')
        )
          continue;
        const color = dict.get(PDFName.of('ColorSpace'));
        if (
          color !== PDFName.of('DeviceRGB') &&
          color !== PDFName.of('DeviceGray')
        )
          continue;
        if (
          ['SMask', 'Mask', 'Decode', 'DecodeParms'].some((key) =>
            dict.has(PDFName.of(key))
          )
        )
          continue;
        const raw = object.getContents();
        if (raw.byteLength < 40 * 1024) continue;
        const bitmap = await createImageBitmap(
          new Blob([new Uint8Array(raw)], { type: 'image/jpeg' })
        ).catch(() => null);
        if (!bitmap) continue;
        try {
          const scale = Math.min(
            1,
            1700 / Math.max(bitmap.width, bitmap.height)
          );
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(bitmap.width * scale));
          canvas.height = Math.max(1, Math.round(bitmap.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          const jpeg = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.75)
          );
          if (!jpeg || jpeg.size >= raw.byteLength * 0.92) continue;
          const next = dict.clone(doc.context);
          next.set(PDFName.of('Width'), PDFNumber.of(canvas.width));
          next.set(PDFName.of('Height'), PDFNumber.of(canvas.height));
          next.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
          next.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
          doc.context.assign(
            reference,
            PDFRawStream.of(next, new Uint8Array(await jpeg.arrayBuffer()))
          );
        } finally {
          bitmap.close();
        }
      }
    }
    const bytes = await doc.save();
    return new Uint8Array(bytes).buffer;
  } catch {
    return null;
  }
}

export function buildPdfFromJpegPages(
  pages: Array<{
    jpegBytes: Uint8Array;
    widthPt: number;
    heightPt: number;
    pixelWidth: number;
    pixelHeight: number;
  }>
): ArrayBuffer {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [0]; // object 0
  let byteLength = 0;

  const pushStr = (s: string) => {
    const bytes = ASCII_ENCODER.encode(s);
    parts.push(bytes);
    byteLength += bytes.byteLength;
  };
  const pushBytes = (b: Uint8Array) => {
    parts.push(b);
    byteLength += b.byteLength;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // Object 1: Catalog, Object 2: Pages
  const totalObjects = 2 + pages.length * 3;
  const pageObjNumbers: number[] = [];

  for (let i = 0; i < pages.length; i++) {
    pageObjNumbers.push(3 + i * 3);
  }

  // Obj 1: Catalog
  offsets[1] = byteLength;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets[2] = byteLength;
  const kids = pageObjNumbers.map((n) => `${n} 0 R`).join(' ');
  pushStr(
    `2 0 obj\n<< /Type /Pages /Count ${pages.length} /Kids [ ${kids} ] >>\nendobj\n`
  );

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageObjNum = 3 + i * 3;
    const contentObjNum = pageObjNum + 1;
    const imageObjNum = pageObjNum + 2;

    const wPt = Math.round(p.widthPt * 100) / 100;
    const hPt = Math.round(p.heightPt * 100) / 100;

    // Page object
    offsets[pageObjNum] = byteLength;
    pushStr(
      `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${wPt} ${hPt} ] /Resources << /XObject << /Im0 ${imageObjNum} 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj\n`
    );

    // Content stream drawing /Im0
    const contentStream = `q ${wPt} 0 0 ${hPt} 0 0 cm /Im0 Do Q\n`;
    offsets[contentObjNum] = byteLength;
    pushStr(
      `${contentObjNum} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
    );

    // Image XObject
    offsets[imageObjNum] = byteLength;
    pushStr(
      `${imageObjNum} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.pixelWidth} /Height ${p.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.byteLength} >>\nstream\n`
    );
    pushBytes(p.jpegBytes);
    pushStr('\nendstream\nendobj\n');
  }

  const xrefOffset = byteLength;
  pushStr(`xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`);
  for (let objNum = 1; objNum <= totalObjects; objNum++) {
    const off = String(offsets[objNum] ?? 0).padStart(10, '0');
    pushStr(`${off} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  const out = new Uint8Array(byteLength);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out.buffer;
}

async function compressPdfViaCanvasFallback(
  buffer: ArrayBuffer,
  targetMaxBytes: number,
  onProgress?: (percent: number, message: string) => void
): Promise<ArrayBuffer | null> {
  if (typeof document === 'undefined') return null;

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer.slice(0)),
    useSystemFonts: true,
  });

  try {
    const pdf = await loadingTask.promise;
    const numPages = pdf.numPages;
    if (numPages === 0) return null;

    // Budget per page so total stays comfortably below targetMaxBytes
    const budgetPerPage = Math.max(
      35 * 1024,
      Math.floor((targetMaxBytes * 0.88) / numPages)
    );
    const maxPixelHeight = budgetPerPage < 90 * 1024 ? 1250 : 1550;
    const jpegQuality = budgetPerPage < 90 * 1024 ? 0.62 : 0.72;

    const renderedPages: Array<{
      jpegBytes: Uint8Array;
      widthPt: number;
      heightPt: number;
      pixelWidth: number;
      pixelHeight: number;
    }> = [];

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      if (pageNum === 1 || pageNum % 4 === 0 || pageNum === numPages) {
        const pct = 86 + Math.min(9, Math.round((pageNum / numPages) * 9));
        onProgress?.(
          pct,
          `Kompresowanie dużego PDF (${pageNum}/${numPages} stron)...`
        );
      }

      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(
        1.6,
        maxPixelHeight / Math.max(1, baseViewport.height)
      );
      const viewport = page.getViewport({ scale });

      const pixelWidth = Math.max(1, Math.round(viewport.width));
      const pixelHeight = Math.max(1, Math.round(viewport.height));
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, pixelWidth, pixelHeight);

      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
      }).promise;

      page.cleanup();
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', jpegQuality)
      );
      if (!blob) return null;

      renderedPages.push({
        jpegBytes: new Uint8Array(await blob.arrayBuffer()),
        widthPt: baseViewport.width,
        heightPt: baseViewport.height,
        pixelWidth,
        pixelHeight,
      });
    }

    return buildPdfFromJpegPages(renderedPages);
  } catch {
    return null;
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * Automatically compresses a PDF buffer when it exceeds the compression threshold
 * (or the user's remaining 50 MB quota).
 *
 * Strategy:
 * 1. Option 1 (Primary): Downscales and JPEG-recompresses embedded `/Subtype /Image`
 *    XObject streams in-place while preserving vector text, fonts, and layout.
 * 2. Fallback: If the file still exceeds `targetMaxBytes` (e.g., 70 MB PDF using
 *    non-standard image filters or scanned CCITT/JBIG2 masks), re-encodes pages to
 *    fit inside the user's remaining storage limit.
 */
export async function compressPdfIfNeeded(
  buffer: ArrayBuffer,
  options: {
    thresholdBytes: number;
    targetMaxBytes: number;
    onProgress?: (percent: number, message: string) => void;
  }
): Promise<PdfCompressionResult> {
  const originalBytes = buffer.byteLength;
  const shouldCompress =
    originalBytes > options.thresholdBytes ||
    originalBytes > options.targetMaxBytes;

  if (!shouldCompress) {
    return {
      buffer,
      wasCompressed: false,
      originalBytes,
      compressedBytes: originalBytes,
      rasterized: false,
    };
  }

  options.onProgress?.(
    84,
    `Kompresowanie PDF (${formatMegabytes(originalBytes)})...`
  );

  // Rebuild valid object references while retaining text, fonts and outlines.
  let bestBuffer = buffer;
  let rasterized = false;
  const opt1Buffer = await compressEmbeddedImages(buffer);
  if (opt1Buffer && opt1Buffer.byteLength < bestBuffer.byteLength) {
    bestBuffer = opt1Buffer;
  }

  // Step 2: If still above the user's remaining storage quota (e.g. > 50 MB), run fallback
  if (bestBuffer.byteLength > options.targetMaxBytes) {
    const fallbackBuffer = await compressPdfViaCanvasFallback(
      buffer,
      options.targetMaxBytes,
      options.onProgress
    );
    if (fallbackBuffer && fallbackBuffer.byteLength < bestBuffer.byteLength) {
      bestBuffer = fallbackBuffer;
      rasterized = true;
    }
  }

  return {
    buffer: bestBuffer,
    wasCompressed: bestBuffer.byteLength < originalBytes,
    originalBytes,
    compressedBytes: bestBuffer.byteLength,
    rasterized,
  };
}
