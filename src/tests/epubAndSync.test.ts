import { describe, expect, it } from 'vitest';
import { extractParagraphsFromHtml } from '../lib/epubParser';
import { assertCanAddBookWithSize } from '../lib/limits';
import { BookImportError } from '../types/book';

describe('epubParser & limits', () => {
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

  it('enforces max 5 books and 50 MB total storage quota', () => {
    const tenMb = 10 * 1024 * 1024;
    const fourBooks = [
      { fileHash: 'h1', fileSize: tenMb },
      { fileHash: 'h2', fileSize: tenMb },
      { fileHash: 'h3', fileSize: tenMb },
      { fileHash: 'h4', fileSize: tenMb },
    ];

    expect(() =>
      assertCanAddBookWithSize(fourBooks, tenMb, 'h5')
    ).not.toThrow();

    try {
      assertCanAddBookWithSize(fourBooks, 11 * 1024 * 1024, 'h5');
      expect.unreachable('expected STORAGE_LIMIT_EXCEEDED');
    } catch (err) {
      expect(err).toBeInstanceOf(BookImportError);
      expect((err as BookImportError).code).toBe('STORAGE_LIMIT_EXCEEDED');
    }

    const fiveBooks = [...fourBooks, { fileHash: 'h5', fileSize: 1024 }];
    try {
      assertCanAddBookWithSize(fiveBooks, 1024, 'h6');
      expect.unreachable('expected BOOK_LIMIT_REACHED');
    } catch (err) {
      expect(err).toBeInstanceOf(BookImportError);
      expect((err as BookImportError).code).toBe('BOOK_LIMIT_REACHED');
    }
  });
});
