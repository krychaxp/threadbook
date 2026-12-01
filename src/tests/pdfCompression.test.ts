import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFDict, PDFString } from 'pdf-lib';
import {
  compressEmbeddedImages,
  compressPdfIfNeeded,
} from '../lib/pdfCompressor';

async function textPdf() {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Preserved title');
  pdf.addPage([400, 600]).drawText('Selectable vector text', { x: 30, y: 500 });
  const outline = pdf.context.obj({ Type: 'Outlines', Count: 0 });
  pdf.catalog.set(PDFName.of('Outlines'), pdf.context.register(outline));
  pdf.catalog.set(PDFName.of('CustomEntry'), PDFString.of('preserved'));
  return new Uint8Array(await pdf.save({ useObjectStreams: true })).buffer;
}

describe('PDF compression', () => {
  it('rebuilds PDFs with object streams without losing pages, metadata or catalog entries', async () => {
    const compressed = await compressEmbeddedImages(await textPdf());
    expect(compressed).not.toBeNull();
    const result = await PDFDocument.load(compressed!);
    expect(result.getPageCount()).toBe(1);
    expect(result.getTitle()).toBe('Preserved title');
    expect(
      result.catalog.lookup(PDFName.of('Outlines'), PDFDict)
    ).toBeDefined();
    expect(
      result.catalog.lookup(PDFName.of('CustomEntry'), PDFString).decodeText()
    ).toBe('preserved');
    expect(result.getPage(0).node.Contents()).toBeDefined();
  });

  it('returns the exact original buffer below the compression threshold', async () => {
    const buffer = await textPdf();
    const result = await compressPdfIfNeeded(buffer, {
      thresholdBytes: buffer.byteLength + 1,
      targetMaxBytes: buffer.byteLength + 1,
    });
    expect(result.buffer).toBe(buffer);
    expect(result.wasCompressed).toBe(false);
    expect(result.rasterized).toBe(false);
  });

  it('does not damage unsupported or corrupt input during image compression', async () => {
    expect(
      await compressEmbeddedImages(new TextEncoder().encode('not a PDF').buffer)
    ).toBeNull();
  });
});
