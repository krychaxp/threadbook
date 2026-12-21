import type { Page } from '@playwright/test';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type {
  Book,
  Note,
  OriginalPage,
  PdfPageColors,
  PdfScrollDirection,
  Post,
  ReaderSettings,
  ReaderTheme,
  ReadingActivityDay,
} from '../../src/types/book';

export const FIXED_NOW = new Date('2026-11-24T12:00:00.000Z');
const FIXED_TIMESTAMP = FIXED_NOW.getTime();

const GUEST_DATABASE_NAME = 'ThreadBookDB';
const GUEST_DATABASE_VERSION = 6;

const EPUB_BOOK_ID = 'visual-epub-1';
const PDF_BOOK_ID = 'visual-pdf-1';

export const VISUAL_BOOKS = {
  epubId: EPUB_BOOK_ID,
  pdfId: PDF_BOOK_ID,
} as const;

let cachedPdfBytes: number[] | null = null;

export async function getDeterministicPdfBytes(): Promise<number[]> {
  if (cachedPdfBytes) return cachedPdfBytes;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('Architektura czytelnych interfejsow');
  pdfDoc.setAuthor('Jan Nowak');
  pdfDoc.setCreationDate(FIXED_NOW);
  pdfDoc.setModificationDate(FIXED_NOW);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const drawPage = (
    pageNumber: number,
    heading: string,
    bodyLines: string[]
  ) => {
    const page = pdfDoc.addPage([420, 595]);
    const { width, height } = page.getSize();

    page.drawRectangle({
      x: 0,
      y: 0,
      width,
      height,
      color: rgb(1, 1, 1),
    });

    page.drawRectangle({
      x: 36,
      y: height - 92,
      width: width - 72,
      height: 52,
      color: rgb(0.93, 0.96, 1),
      borderColor: rgb(0.23, 0.51, 0.96),
      borderWidth: 1.5,
    });

    page.drawText(`ROZDZIAL ${pageNumber}`, {
      x: 48,
      y: height - 58,
      size: 10,
      font: fontBold,
      color: rgb(0.15, 0.39, 0.92),
    });

    page.drawText(heading, {
      x: 48,
      y: height - 78,
      size: 15,
      font: fontBold,
      color: rgb(0.09, 0.09, 0.11),
    });

    let cursorY = height - 132;
    for (const line of bodyLines) {
      page.drawText(line, {
        x: 36,
        y: cursorY,
        size: 12,
        font: fontRegular,
        color: rgb(0.15, 0.15, 0.18),
      });
      cursorY -= 22;
    }

    page.drawLine({
      start: { x: 36, y: 64 },
      end: { x: width - 36, y: 64 },
      thickness: 1,
      color: rgb(0.84, 0.84, 0.87),
    });

    page.drawText(`ThreadBook Visual Fixture — Strona ${pageNumber} z 2`, {
      x: 36,
      y: 44,
      size: 9,
      font: fontRegular,
      color: rgb(0.45, 0.45, 0.5),
    });
  };

  drawPage(1, 'Rytm czytania i hierarchia', [
    'Dobrze zaprojektowana strona pozwala skupic wzrok na tresci.',
    'Krotkie bloki tekstu ograniczaja zmeczenie podczas dluzszych sesji.',
    'Ten dokument sluzy jako deterministyczny wzorzec do testow',
    'wizualnych — pozwala sprawdzic renderowanie PDF oraz tryb',
    'odwroconych kolorow bez wplywu czynnikow zewnetrznych.',
  ]);

  drawPage(2, 'Nawigacja i kontrola postepu', [
    'Przechodzenie miedzy stronami powinno byc plynne i przewidywalne.',
    'Zakladki oraz notatki pozwalaja szybko wracac do waznych miejsc.',
  ]);

  const bytes = await pdfDoc.save({ useObjectStreams: false });
  cachedPdfBytes = Array.from(bytes);
  return cachedPdfBytes;
}

export interface SeedVisualStateOptions {
  populated?: boolean;
  theme?: ReaderTheme;
  pdfPageColors?: PdfPageColors;
  pdfScrollDirection?: PdfScrollDirection;
  lastOpenedBookId?: string;
  targetPath?: string;
}

interface SeedPayload {
  settings: ReaderSettings;
  books: Book[];
  posts: Post[];
  notes: Note[];
  originalPages: OriginalPage[];
  readingDays: ReadingActivityDay[];
  pdfBytes: number[] | null;
}

async function buildSeedPayload(
  options: SeedVisualStateOptions
): Promise<SeedPayload> {
  const settings: ReaderSettings = {
    id: 'reader-settings',
    theme: options.theme ?? 'dark',
    pdfPageColors: options.pdfPageColors ?? 'original',
    fontSize: 'md',
    lineSpacing: 'normal',
    showThreadLines: true,
    pdfScrollDirection: options.pdfScrollDirection ?? 'vertical',
    ...(options.lastOpenedBookId
      ? { lastOpenedBookId: options.lastOpenedBookId }
      : {}),
  };

  if (!options.populated) {
    return {
      settings,
      books: [],
      posts: [],
      notes: [],
      originalPages: [],
      readingDays: [],
      pdfBytes: null,
    };
  }

  const pdfBytes = await getDeterministicPdfBytes();

  const books: Book[] = [
    {
      id: EPUB_BOOK_ID,
      title: 'Sztuka skupionego czytania',
      author: 'Anna Kowalska',
      format: 'epub',
      fileHash: 'visual-hash-epub-1',
      fileSize: 1_468_006,
      totalPosts: 3,
      readCount: 1,
      bookmarkedCount: 1,
      preferredView: 'text',
      coverColor: '#2563eb',
      createdAt: FIXED_TIMESTAMP - 86_400_000 * 5,
      lastReadAt: FIXED_TIMESTAMP - 3_600_000,
    },
    {
      id: PDF_BOOK_ID,
      title: 'Architektura czytelnych interfejsów',
      author: 'Jan Nowak',
      format: 'pdf',
      fileHash: 'visual-hash-pdf-1',
      fileSize: 2_621_440,
      totalPosts: 0,
      readCount: 0,
      bookmarkedCount: 0,
      originalPageCount: 2,
      originalReadCount: 1,
      originalBookmarkedCount: 1,
      preferredView: 'original',
      coverColor: '#059669',
      createdAt: FIXED_TIMESTAMP - 86_400_000 * 2,
      lastReadAt: FIXED_TIMESTAMP - 1_800_000,
    },
  ];

  const posts: Post[] = [
    {
      id: `${EPUB_BOOK_ID}:0`,
      bookId: EPUB_BOOK_ID,
      index: 0,
      content:
        'Czytanie w krótkich, logicznych blokach obniża próg wejścia i pomaga utrzymać regularny nawyk każdego dnia.',
      chapterTitle: 'Rozdział 1: Rytm uwagi',
      chapterIndex: 0,
      isRead: true,
      readAt: FIXED_TIMESTAMP - 86_400_000,
      bookmarked: false,
    },
    {
      id: `${EPUB_BOOK_ID}:1`,
      bookId: EPUB_BOOK_ID,
      index: 1,
      content:
        'Zapisywanie krótkich notatek bezpośrednio przy fragmencie tekstu sprawia, że kluczowe idee zostają w pamięci znacznie dłużej niż samo bierne przeglądanie stron.',
      chapterTitle: 'Rozdział 1: Rytm uwagi',
      chapterIndex: 0,
      isRead: false,
      bookmarked: true,
    },
    {
      id: `${EPUB_BOOK_ID}:2`,
      bookId: EPUB_BOOK_ID,
      index: 2,
      content:
        'W kolejnym rozdziale przyjrzymy się temu, jak projektować spokojne narzędzia bez zbędnych rozpraszaczy wizualnych.',
      chapterTitle: 'Rozdział 2: Spokojne narzędzia',
      chapterIndex: 1,
      isRead: false,
      bookmarked: false,
    },
  ];

  const notes: Note[] = [
    {
      id: 'visual-note-1',
      bookId: EPUB_BOOK_ID,
      postId: `${EPUB_BOOK_ID}:1`,
      postIndex: 1,
      text: 'Warto wracać do zapisanych cytatów raz w tygodniu.',
      createdAt: FIXED_TIMESTAMP - 7_200_000,
      updatedAt: FIXED_TIMESTAMP - 3_600_000,
    },
  ];

  const originalPages: OriginalPage[] = [
    {
      id: `${PDF_BOOK_ID}:page:1`,
      bookId: PDF_BOOK_ID,
      pageNumber: 1,
      chapterTitle: 'Rozdział 1',
      isRead: true,
      readAt: FIXED_TIMESTAMP - 3_600_000,
      bookmarked: true,
    },
    {
      id: `${PDF_BOOK_ID}:page:2`,
      bookId: PDF_BOOK_ID,
      pageNumber: 2,
      chapterTitle: 'Rozdział 2',
      isRead: false,
      bookmarked: false,
    },
  ];

  const readingDays: ReadingActivityDay[] = [
    { date: '2026-11-21', pagesRead: 2, postsRead: 4, goalMet: true },
    { date: '2026-11-22', pagesRead: 3, postsRead: 2, goalMet: true },
    { date: '2026-11-23', pagesRead: 1, postsRead: 5, goalMet: true },
    { date: '2026-11-24', pagesRead: 1, postsRead: 2, goalMet: true },
  ];

  return {
    settings,
    books,
    posts,
    notes,
    originalPages,
    readingDays,
    pdfBytes,
  };
}

export async function prepareVisualPage(
  page: Page,
  options: SeedVisualStateOptions = {}
): Promise<void> {
  // Neutralize experimental Web Install API so PWA button visibility is deterministic across Chromium versions.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'install', {
      configurable: true,
      value: undefined,
    });
  });

  await page.clock.setFixedTime(FIXED_NOW);

  // Block telemetry and any external origins so visual snapshots are 100% deterministic.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const isLocal =
      url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    if (isLocal && url.pathname === '/__visual-seed__') {
      return route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body></body></html>',
      });
    }
    if (!isLocal || url.pathname.startsWith('/_vercel/')) {
      return route.fulfill({ status: 204, body: '' });
    }
    return route.continue();
  });

  const payload = await buildSeedPayload(options);

  // Seed IndexedDB and localStorage on a blank same-origin document before the app mounts.
  await page.goto('/__visual-seed__', { waitUntil: 'domcontentloaded' });

  await page.evaluate(
    async ({
      dbName,
      dbVersion,
      seed,
      pdfBookId,
      fixedTimestamp,
    }: {
      dbName: string;
      dbVersion: number;
      seed: SeedPayload;
      pdfBookId: string;
      fixedTimestamp: number;
    }) => {
      window.localStorage.clear();
      if (seed.books.length > 0) {
        window.localStorage.setItem(
          'threadbook:guest-positions:v1',
          JSON.stringify({
            [seed.books[0].id]: { postIndex: 0, updatedAt: fixedTimestamp },
          })
        );
      }

      const openDb = (): Promise<IDBDatabase> =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open(dbName, dbVersion);
          req.onupgradeneeded = () => {
            const database = req.result;
            const stores: Array<[string, string]> = [
              ['books', 'id'],
              ['posts', 'id'],
              ['originalPages', 'id'],
              ['notes', 'id'],
              ['settings', 'id'],
              ['readingDays', 'date'],
              ['sourceFiles', 'bookId'],
            ];
            for (const [name, keyPath] of stores) {
              if (!database.objectStoreNames.contains(name)) {
                database.createObjectStore(name, { keyPath });
              }
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });

      const database = await openDb();
      const storeNames = [
        'books',
        'posts',
        'originalPages',
        'notes',
        'settings',
        'readingDays',
        'sourceFiles',
      ];

      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction(storeNames, 'readwrite');
        for (const name of storeNames) {
          tx.objectStore(name).clear();
        }
        tx.objectStore('settings').put(seed.settings);
        for (const book of seed.books) tx.objectStore('books').put(book);
        for (const post of seed.posts) tx.objectStore('posts').put(post);
        for (const origPage of seed.originalPages) {
          tx.objectStore('originalPages').put(origPage);
        }
        for (const note of seed.notes) tx.objectStore('notes').put(note);
        for (const day of seed.readingDays) {
          tx.objectStore('readingDays').put(day);
        }
        if (seed.pdfBytes) {
          tx.objectStore('sourceFiles').put({
            bookId: pdfBookId,
            mimeType: 'application/pdf',
            blob: new Blob([new Uint8Array(seed.pdfBytes)], {
              type: 'application/pdf',
            }),
            createdAt: fixedTimestamp,
          });
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });

      database.close();
    },
    {
      dbName: GUEST_DATABASE_NAME,
      dbVersion: GUEST_DATABASE_VERSION,
      seed: payload,
      pdfBookId: PDF_BOOK_ID,
      fixedTimestamp: FIXED_TIMESTAMP,
    }
  );

  const targetPath = options.targetPath ?? '/#library';
  await page.goto(targetPath, { waitUntil: 'networkidle' });

  await waitForStableUi(page, payload.settings.theme);
}

export async function waitForStableUi(
  page: Page,
  expectedTheme?: ReaderTheme
): Promise<void> {
  if (expectedTheme) {
    await page.waitForFunction(
      (theme) =>
        document.documentElement.classList.contains('dark') ===
        (theme === 'dark'),
      expectedTheme
    );
  }
  await page.evaluate(async () => {
    if ('fonts' in document) {
      await document.fonts.ready;
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  });
}
