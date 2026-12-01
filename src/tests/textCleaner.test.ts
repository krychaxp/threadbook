import { describe, expect, it } from 'vitest';
import {
  buildVisualLinesFromPdfItems,
  cleanPdfPagesToChapters,
  cleanPdfPagesToPerPagePosts,
  cleanRawPageTexts,
  joinLinesWithHyphenation,
} from '../lib/textCleaner';
import { BookImportError, type PdfExtractedPage } from '../types/book';

describe('textCleaner', () => {
  it('rejoins hyphenated Polish and Unicode words across line breaks', () => {
    expect(joinLinesWithHyphenation('niezwy-', 'kły')).toBe('niezwykły');
    expect(joinLinesWithHyphenation('przygo\u00AD', 'towanie')).toBe(
      'przygotowanie'
    );
    expect(joinLinesWithHyphenation('zażółć gęślą jaź-', 'nią')).toBe(
      'zażółć gęślą jaźnią'
    );
  });

  it('preserves spaced punctuation dashes and joins normal wrapped lines with space', () => {
    expect(joinLinesWithHyphenation('To było dziwne -', 'powiedział.')).toBe(
      'To było dziwne - powiedział.'
    );
    expect(joinLinesWithHyphenation('Pierwsza część', 'zdania.')).toBe(
      'Pierwsza część zdania.'
    );
  });

  it('merges broken PDF lines into paragraphs and keeps intentional paragraph breaks', () => {
    const pages = [
      [
        'To jest pierwsze zdanie akapitu, które zostało',
        'przerwane w połowie linii przez wąską kolumnę',
        'w pliku PDF oraz zawiera przeniesio-',
        'ny wyraz.',
        '',
        'A to jest drugi akapit, który powinien zostać',
        'oddzielony od pierwszego.',
      ].join('\n'),
    ];

    const paragraphs = cleanRawPageTexts(pages);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toBe(
      'To jest pierwsze zdanie akapitu, które zostało przerwane w połowie linii przez wąską kolumnę w pliku PDF oraz zawiera przeniesiony wyraz.'
    );
    expect(paragraphs[1]).toBe(
      'A to jest drugi akapit, który powinien zostać oddzielony od pierwszego.'
    );
  });

  it('strips repeating headers, footers, and standalone page numbers across pages', () => {
    const pages = [
      'Tajemnica Północy\nPierwsza strona właściwego tekstu książki.\n- 1 -',
      'Tajemnica Północy\nDruga strona z dalszym ciągiem opowieści.\nStrona 2',
      'Tajemnica Północy\nTrzecia strona zawiera kolejne zdania.\n3',
      'Tajemnica Północy\nCzwarta strona kończy ten przykład.\nPage 4 of 10',
    ];

    const paragraphs = cleanRawPageTexts(pages);
    const joined = paragraphs.join(' ');
    expect(joined).not.toContain('Tajemnica Północy');
    expect(joined).not.toContain('Strona 2');
    expect(joined).not.toContain('Page 4 of 10');
    expect(joined).not.toMatch(/(?:^|\s)-?\s*[13]\s*-?(?:\s|$)/);
    expect(joined).toContain('Pierwsza strona właściwego tekstu książki.');
    expect(joined).toContain('Czwarta strona kończy ten przykład.');
  });

  it('reconstructs visual lines and paragraph gaps from PDF coordinate items', () => {
    const page: PdfExtractedPage = {
      pageNumber: 1,
      chapterHint: 'Rozdział 1: Początek',
      items: [
        { str: 'Pierwsza', x: 50, y: 700, width: 45, height: 12 },
        { str: 'linia tekstu', x: 102, y: 700, width: 65, height: 12 },
        { str: 'ciągnie', x: 50, y: 684, width: 40, height: 12 },
        { str: 'się dalej.', x: 96, y: 684, width: 48, height: 12 },
        // Larger vertical gap (delta 32 vs 16) -> new paragraph
        { str: 'Nowy', x: 50, y: 652, width: 30, height: 12 },
        { str: 'akapit.', x: 86, y: 652, width: 35, height: 12 },
      ],
    };

    const lines = buildVisualLinesFromPdfItems(page.items);
    expect(lines).toHaveLength(3);
    expect(lines[0].text).toBe('Pierwsza linia tekstu');
    expect(lines[1].paragraphBreakBefore).toBe(false);
    expect(lines[2].paragraphBreakBefore).toBe(true);

    const chapters = cleanPdfPagesToChapters([page], 'Książka');
    expect(chapters).toHaveLength(1);
    expect(chapters[0].chapterTitle).toBe('Rozdział 1: Początek');
    expect(chapters[0].paragraphs).toEqual([
      'Pierwsza linia tekstu ciągnie się dalej.',
      'Nowy akapit.',
    ]);
  });

  it('throws SCANNED_PDF error when PDF pages contain no text layer', () => {
    const scannedPages: PdfExtractedPage[] = [
      { pageNumber: 1, items: [] },
      {
        pageNumber: 2,
        items: [{ str: '   ', x: 0, y: 0, width: 0, height: 12 }],
      },
      { pageNumber: 3, items: [] },
    ];

    expect(() => cleanPdfPagesToChapters(scannedPages, 'Skan')).toThrowError(
      BookImportError
    );

    try {
      cleanPdfPagesToChapters(scannedPages, 'Skan');
    } catch (err) {
      expect(err).toBeInstanceOf(BookImportError);
      expect((err as BookImportError).code).toBe('SCANNED_PDF');
    }
  });

  it('detects inline chapter headings when PDF outline is absent', () => {
    const pages: PdfExtractedPage[] = [
      {
        pageNumber: 1,
        items: [
          { str: 'Rozdział 1', x: 50, y: 740, width: 60, height: 14 },
          {
            str: 'Treść pierwszego rozdziału jest tutaj.',
            x: 50,
            y: 710,
            width: 200,
            height: 12,
          },
          { str: 'Rozdział 2', x: 50, y: 670, width: 60, height: 14 },
          {
            str: 'Treść drugiego rozdziału zaczyna się tu.',
            x: 50,
            y: 640,
            width: 210,
            height: 12,
          },
        ],
      },
    ];

    const chapters = cleanPdfPagesToChapters(pages, 'Domyślny');
    expect(chapters).toHaveLength(2);
    expect(chapters[0].chapterTitle).toBe('Rozdział 1');
    expect(chapters[0].paragraphs).toEqual([
      'Treść pierwszego rozdziału jest tutaj.',
    ]);
    expect(chapters[1].chapterTitle).toBe('Rozdział 2');
    expect(chapters[1].paragraphs).toEqual([
      'Treść drugiego rozdziału zaczyna się tu.',
    ]);
  });

  it('orders two-column PDF pages left-column top-to-bottom then right-column top-to-bottom', () => {
    const page: PdfExtractedPage = {
      pageNumber: 1,
      pageWidth: 600,
      items: [
        // Full-width top header
        {
          str: 'Artykuł badawczy',
          x: 180,
          y: 760,
          width: 220,
          height: 18,
          isBold: true,
        },
        // Left column (x: 40..250)
        {
          str: 'Lewa kolumna linia pierwsza',
          x: 40,
          y: 710,
          width: 190,
          height: 11,
        },
        {
          str: 'i kontynuacja lewej kolumny.',
          x: 40,
          y: 694,
          width: 185,
          height: 11,
        },
        {
          str: 'Drugi wiersz lewej kolumny',
          x: 40,
          y: 678,
          width: 180,
          height: 11,
        },
        {
          str: 'oraz trzecia linia po lewej',
          x: 40,
          y: 662,
          width: 175,
          height: 11,
        },
        {
          str: 'zakończona kropką tutaj.',
          x: 40,
          y: 646,
          width: 165,
          height: 11,
        },
        // Right column (x: 330..550) at overlapping Y coordinates
        {
          str: 'Prawa kolumna zaczyna się',
          x: 330,
          y: 710,
          width: 190,
          height: 11,
        },
        {
          str: 'dopiero po lewej kolumnie.',
          x: 330,
          y: 694,
          width: 185,
          height: 11,
        },
        {
          str: 'Kolejne zdanie po prawej',
          x: 330,
          y: 678,
          width: 180,
          height: 11,
        },
        {
          str: 'stronie dokumentu nauko-',
          x: 330,
          y: 662,
          width: 175,
          height: 11,
        },
        { str: 'wego kończy całość.', x: 330, y: 646, width: 165, height: 11 },
        // Extra items to satisfy 12+ item threshold
        { str: 'Dodatkowa linia lewa.', x: 40, y: 630, width: 150, height: 11 },
        {
          str: 'Dodatkowa linia prawa.',
          x: 330,
          y: 630,
          width: 150,
          height: 11,
        },
      ],
    };

    const chapters = cleanPdfPagesToChapters([page], 'Fallback');
    expect(chapters).toHaveLength(1);
    expect(chapters[0].chapterTitle).toBe('Artykuł badawczy');

    const joined = chapters[0].paragraphs.join(' ');
    const leftIdx = joined.indexOf('Lewa kolumna linia pierwsza');
    const leftEndIdx = joined.indexOf('zakończona kropką tutaj.');
    const rightIdx = joined.indexOf('Prawa kolumna zaczyna się');
    expect(leftIdx).toBeGreaterThanOrEqual(0);
    expect(leftEndIdx).toBeGreaterThan(leftIdx);
    expect(rightIdx).toBeGreaterThan(leftEndIdx);
    expect(joined).toContain('naukowego kończy całość.');
  });

  it('detects chapters by larger font size even without explicit "Rozdział" keyword', () => {
    const page: PdfExtractedPage = {
      pageNumber: 1,
      items: [
        {
          str: 'Wprowadzenie do tematu',
          x: 50,
          y: 740,
          width: 190,
          height: 18,
          isBold: true,
        },
        {
          str: 'Pierwszy akapit zwykłego tekstu ma standardową wysokość fontu w całym dokumencie.',
          x: 50,
          y: 710,
          width: 420,
          height: 11,
        },
        {
          str: 'Metodologia badań',
          x: 50,
          y: 660,
          width: 160,
          height: 18,
          isBold: true,
        },
        {
          str: 'Druga sekcja opisuje konkretne podejście badawcze i narzędzia.',
          x: 50,
          y: 630,
          width: 390,
          height: 11,
        },
      ],
    };

    const chapters = cleanPdfPagesToChapters([page], 'Domyślny');
    expect(chapters).toHaveLength(2);
    expect(chapters[0].chapterTitle).toBe('Wprowadzenie do tematu');
    expect(chapters[1].chapterTitle).toBe('Metodologia badań');
  });

  it('does not misclassify single-column Polish pages with fragmented diacritics as two-column and strips 1pt watermarks', () => {
    const page: PdfExtractedPage = {
      pageNumber: 1,
      pageWidth: 476,
      items: [
        // Microscopic 1pt watermark hash
        {
          str: '7aaa2b9efff24ffbc0bd4e2c34c0c7f77',
          x: 238,
          y: 0,
          width: 12,
          height: 1,
        },
        // Row 1 (fragments split around midX ~238, touching continuously)
        { str: '— Z', x: 62, y: 592, width: 16, height: 10 },
        { str: 'ł', x: 78, y: 592, width: 3, height: 10 },
        { str: 'am je — rozkaza', x: 81, y: 592, width: 67, height: 10 },
        { str: 'ł', x: 148, y: 592, width: 3, height: 10 },
        { str: '. Ucze', x: 151, y: 592, width: 25, height: 10 },
        { str: 'ń', x: 176, y: 592, width: 6, height: 10 },
        { str: ' zaczął się natężać,', x: 184, y: 592, width: 98, height: 10 },
        { str: ' ale nie przynios', x: 282, y: 592, width: 75, height: 10 },
        { str: 'ł', x: 357, y: 592, width: 3, height: 10 },
        { str: 'o rezultatu.', x: 360, y: 592, width: 57, height: 10 },
        // Row 2
        { str: '— To nie jest mo', x: 62, y: 577, width: 73, height: 10 },
        { str: 'ż', x: 135, y: 577, width: 4, height: 10 },
        { str: 'liwe — powiedzia', x: 139, y: 577, width: 76, height: 10 },
        { str: 'ł', x: 215, y: 577, width: 3, height: 10 },
        { str: ' cicho do siebie.', x: 220, y: 577, width: 90, height: 10 },
        // Row 3
        { str: 'Kolejne zdanie ci', x: 62, y: 562, width: 76, height: 10 },
        { str: 'ą', x: 138, y: 562, width: 5, height: 10 },
        { str: 'gnie si', x: 143, y: 562, width: 30, height: 10 },
        { str: 'ę', x: 173, y: 562, width: 5, height: 10 },
        { str: ' bez żadnej przerwy.', x: 180, y: 562, width: 110, height: 10 },
        // Row 4
        { str: 'Czwarty wiersz p', x: 62, y: 547, width: 75, height: 10 },
        { str: 'ł', x: 137, y: 547, width: 3, height: 10 },
        { str: 'ynie rów-', x: 140, y: 547, width: 42, height: 10 },
        // Row 5
        { str: 'nie g', x: 62, y: 532, width: 22, height: 10 },
        { str: 'ł', x: 84, y: 532, width: 3, height: 10 },
        { str: 'adko do ko', x: 87, y: 532, width: 48, height: 10 },
        { str: 'ń', x: 135, y: 532, width: 6, height: 10 },
        { str: 'ca akapitu.', x: 141, y: 532, width: 60, height: 10 },
      ],
    };

    const chapters = cleanPdfPagesToChapters([page], 'Heksagon');
    expect(chapters).toHaveLength(1);
    const text = chapters[0].paragraphs.join(' ');
    expect(text).toContain(
      '— Złam je — rozkazał. Uczeń zaczął się natężać, ale nie przyniosło rezultatu.'
    );
    expect(text).toContain(
      '— To nie jest możliwe — powiedział cicho do siebie.'
    );
    expect(text).toContain('płynie równie gładko do końca akapitu.');
    expect(text).not.toContain('7aaa2b9efff24ffbc0bd4e2c34c0c7f77');
  });

  it('creates strictly 1 post per PDF page via cleanPdfPagesToPerPagePosts', () => {
    const pages: PdfExtractedPage[] = [
      {
        pageNumber: 1,
        chapterHint: 'Rozdział 1',
        items: [
          {
            str: 'Pierwsza strona ma dużo treści',
            x: 50,
            y: 700,
            width: 200,
            height: 12,
          },
          {
            str: 'i nie powinna dzielić się na wiele postów.',
            x: 50,
            y: 682,
            width: 240,
            height: 12,
          },
        ],
      },
      {
        pageNumber: 2,
        items: [],
      },
      {
        pageNumber: 3,
        chapterHint: 'Rozdział 2',
        items: [
          {
            str: 'Trzecia strona zaczyna nowy rozdział.',
            x: 50,
            y: 700,
            width: 220,
            height: 12,
          },
        ],
      },
    ];

    const posts = cleanPdfPagesToPerPagePosts(pages, 'Testowa Książka');
    expect(posts).toHaveLength(3);
    expect(posts[0].index).toBe(0);
    expect(posts[0].chapterTitle).toBe('Rozdział 1');
    expect(posts[0].content).toContain('Pierwsza strona ma dużo treści');
    expect(posts[1].index).toBe(1);
    expect(posts[1].content).toBe('(Strona bez tekstu)');
    expect(posts[2].index).toBe(2);
    expect(posts[2].chapterTitle).toBe('Rozdział 2');
    expect(posts[2].chapterIndex).toBe(1);
  });
});
