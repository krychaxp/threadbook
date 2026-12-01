import { describe, expect, it } from 'vitest';
import { extractParagraphsFromHtml } from '../lib/epubParser';
import { validateProgressPayload } from '../lib/progressSync';
import {
  assertCanAddBookWithSize,
  calculateStorageQuota,
  MAX_BOOKS_PER_USER,
  MAX_STORAGE_BYTES,
} from '../lib/limits';
import { buildStoragePath } from '../lib/cloudSync';
import { buildPdfFromJpegPages } from '../lib/pdfCompressor';

describe('epubParser & progressSync', () => {
  it('extracts clean paragraphs and heading from EPUB chapter HTML while ignoring scripts/nav', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Rozdział 3</title>
          <style>body { color: black; }</style>
        </head>
        <body>
          <nav><a href="toc.html">Spis treści</a></nav>
          <h1>Rozdział 3: Podróż</h1>
          <p>Pierwszy akapit w rozdziale z <em>wyróżnieniem</em> tekstu.</p>
          <blockquote>Cytat warty zapamiętania przez czytelnika.</blockquote>
          <script>console.log("ignore me");</script>
        </body>
      </html>
    `;

    const result = extractParagraphsFromHtml(html);
    expect(result.heading).toBe('Rozdział 3: Podróż');
    expect(result.paragraphs).toEqual([
      'Rozdział 3: Podróż',
      'Pierwszy akapit w rozdziale z wyróżnieniem tekstu.',
      'Cytat warty zapamiętania przez czytelnika.',
    ]);
  });

  it('validates ThreadBook progress JSON payload and rejects invalid payloads', () => {
    expect(() => validateProgressPayload({ foo: 'bar' })).toThrow();

    const valid = validateProgressPayload({
      version: 1,
      app: 'ThreadBook',
      exportedAt: '2026-11-16T01:00:00.000Z',
      books: [],
    });

    expect(valid.app).toBe('ThreadBook');
    expect(valid.books).toEqual([]);

    expect(
      validateProgressPayload({
        ...valid,
        settings: { theme: 'dark', readingTheme: 'reading' },
      }).settings
    ).toEqual({ theme: 'dark' });
    expect(
      validateProgressPayload({
        ...valid,
        settings: { theme: 'light', pdfPageColors: 'inverted' },
      }).settings
    ).toEqual({ theme: 'light', pdfPageColors: 'inverted' });
  });

  it('enforces max 5 books and 50 MB total storage quota', () => {
    const tenMb = 10 * 1024 * 1024;
    const fourBooks = [
      { fileHash: 'h1', fileSize: tenMb },
      { fileHash: 'h2', fileSize: tenMb },
      { fileHash: 'h3', fileSize: tenMb },
      { fileHash: 'h4', fileSize: tenMb },
    ];

    const quota = calculateStorageQuota(fourBooks);
    expect(quota.bookCount).toBe(4);
    expect(quota.remainingBooks).toBe(1);
    expect(quota.usedBytes).toBe(4 * tenMb);
    expect(quota.remainingBytes).toBe(MAX_STORAGE_BYTES - 4 * tenMb);
    expect(quota.usagePercent).toBe(80);
    expect(quota.isBookLimitReached).toBe(false);

    // 5th book of 10 MB fits exactly in 50 MB
    expect(() =>
      assertCanAddBookWithSize(fourBooks, tenMb, 'h5')
    ).not.toThrow();

    // 5th book of 11 MB exceeds 50 MB
    expect(() =>
      assertCanAddBookWithSize(fourBooks, 11 * 1024 * 1024, 'h5')
    ).toThrow(/50 MB/);

    // 6th book exceeds MAX_BOOKS_PER_USER (5)
    const fiveBooks = [...fourBooks, { fileHash: 'h5', fileSize: 1024 }];
    expect(fiveBooks.length).toBe(MAX_BOOKS_PER_USER);
    expect(() => assertCanAddBookWithSize(fiveBooks, 1024, 'h6')).toThrow(
      /limit 5 książek/i
    );
  });

  it('builds an account-scoped Storage path', () => {
    expect(buildStoragePath('user-123', 'abc999', 'pdf')).toBe(
      'user-123/abc999.pdf'
    );
  });

  it('builds a PDF container for rasterized pages', () => {
    const rebuilt = buildPdfFromJpegPages([
      {
        jpegBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        widthPt: 595,
        heightPt: 842,
        pixelWidth: 800,
        pixelHeight: 1132,
      },
    ]);
    const text = new TextDecoder('latin1').decode(rebuilt);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.includes('/Subtype /Image')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
  });
});
