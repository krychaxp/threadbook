import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { buildPdfFromJpegPages } from '../lib/pdfCompressor';

it('writes a readable PDF with the original page sizes and order after rasterization', async () => {
  const jpegBytes = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);
  const bytes = buildPdfFromJpegPages([
    {
      jpegBytes,
      widthPt: 400,
      heightPt: 600,
      pixelWidth: 800,
      pixelHeight: 1200,
    },
    {
      jpegBytes,
      widthPt: 600,
      heightPt: 400,
      pixelWidth: 1200,
      pixelHeight: 800,
    },
  ]);
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPages().map((page) => page.getSize())).toEqual([
    { width: 400, height: 600 },
    { width: 600, height: 400 },
  ]);
});
