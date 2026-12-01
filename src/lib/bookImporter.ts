import {
  db,
  batchSessionChanges,
  requireAccountSession,
  getReadingSession,
  assertReadingSession,
  assertAccountSession,
} from '../db/sessionStore';
import { saveNewCloudBook } from './cloudSync';
import { saveGuestBook } from '../db/guestStore';
import { scheduleAccountCacheSync } from '../db/resumeCache';
import {
  BookImportError,
  type Book,
  type BookFormat,
  type BookViewMode,
  type OriginalPage,
  type PdfExtractedPage,
  type Post,
  type RawPostDraft,
  type SourceFileRecord,
} from '../types/book';
import type {
  WorkerRequest,
  WorkerResponse,
} from '../workers/textPipeline.worker';
import {
  assertCanAddBookWithSize,
  formatMegabytes,
  MAX_BOOKS_PER_USER,
  MAX_STORAGE_BYTES,
  PDF_COMPRESSION_THRESHOLD_BYTES,
} from './limits';

const COVER_COLORS = [
  '#3b82f6',
  '#8b5cf6',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#6366f1',
  '#ef4444',
];

function pickCoverColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_COLORS[Math.abs(hash) % COVER_COLORS.length];
}

export async function computeFileHash(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  const step = Math.max(1, Math.floor(bytes.length / 4096));
  for (let i = 0; i < bytes.length; i += step) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
  }
  return `fnv-${bytes.length}-${(h1 >>> 0).toString(16)}`;
}

function runTextPipelineWorker(
  request: WorkerRequest
): Promise<WorkerResponse> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('../workers/textPipeline.worker.ts', import.meta.url),
      { type: 'module' }
    );

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const data = event.data;
      worker.terminate();
      if (data.type === 'error') {
        if (data.code !== 'UNKNOWN') {
          reject(new BookImportError(data.code, data.message));
        } else {
          reject(new Error(data.message));
        }
        return;
      }
      resolve(data);
    };

    worker.onerror = (err) => {
      worker.terminate();
      reject(
        new Error(
          err.message ||
            'Błąd Web Workera podczas przetwarzania tekstu książki.'
        )
      );
    };

    worker.postMessage(request);
  });
}

function stripExtension(filename: string): string {
  return filename.replace(/\.(pdf|epub)$/i, '').trim() || 'Bez tytułu';
}

function detectFormat(file: File): BookFormat {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    return 'pdf';
  }
  if (name.endsWith('.epub') || file.type === 'application/epub+zip') {
    return 'epub';
  }
  throw new BookImportError(
    'UNSUPPORTED_FORMAT',
    `Nieobsługiwany format pliku (${file.name}). Wybierz plik PDF lub EPUB.`
  );
}

function buildOriginalPageDrafts(
  bookId: string,
  pages: PdfExtractedPage[]
): OriginalPage[] {
  let currentChapter: string | undefined;
  return pages.map((page) => {
    if (page.chapterHint) {
      currentChapter = page.chapterHint;
    }
    return {
      id: `${bookId}:page:${page.pageNumber}`,
      bookId,
      pageNumber: page.pageNumber,
      chapterTitle: currentChapter,
      isRead: false,
      bookmarked: false,
    };
  });
}

export interface BookImportResult {
  book: Book;
  notice?: string;
}

export interface CloudBookSeed {
  bookId: string;
  fileHash: string;
  title: string;
  author: string;
  format: BookFormat;
  preferredView?: BookViewMode;
  coverColor?: string;
  createdAt: number;
  lastReadAt: number;
}

export async function importBookFile(
  file: File,
  onProgress?: (percent: number, message: string) => void
): Promise<BookImportResult> {
  const session = getReadingSession();
  const format = detectFormat(file);
  const fallbackTitle = stripExtension(file.name);

  onProgress?.(2, 'Wczytywanie pliku...');
  const buffer = await file.arrayBuffer();
  const fileHash = await computeFileHash(buffer);

  // Check if this exact book is already in the library
  const existingBooks = await db.books.toArray();
  const duplicate = existingBooks.find((b) => b.fileHash === fileHash);
  if (duplicate) {
    onProgress?.(100, 'Gotowe!');
    return {
      book: duplicate,
      notice: 'Ta książka jest już w Twojej bibliotece.',
    };
  }

  // Enforce 5-book limit upfront
  if (existingBooks.length >= MAX_BOOKS_PER_USER) {
    throw new BookImportError(
      'BOOK_LIMIT_REACHED',
      `Osiągnięto limit ${MAX_BOOKS_PER_USER} książek w profilu. Usuń jedną z książek z biblioteki, aby dodać nową.`
    );
  }

  const usedBytes = existingBooks.reduce(
    (sum, b) => sum + Math.max(0, b.fileSize ?? 0),
    0
  );
  const remainingBytes = Math.max(0, MAX_STORAGE_BYTES - usedBytes);
  if (remainingBytes <= 0) {
    throw new BookImportError(
      'STORAGE_LIMIT_EXCEEDED',
      'Wykorzystano pełny limit 50 MB na książki. Usuń jedną z książek z biblioteki.'
    );
  }

  // For EPUB, we cannot recompress images like PDF, so check size immediately
  if (format === 'epub') {
    assertCanAddBookWithSize(existingBooks, buffer.byteLength, fileHash);
  }

  let title: string;
  let author: string;
  let extractedPdfPages: PdfExtractedPage[] = [];
  let drafts: RawPostDraft[] = [];

  if (format === 'pdf') {
    const { extractPdfInWorker } = await import('./pdfParser');
    const extracted = await extractPdfInWorker(
      buffer,
      fallbackTitle,
      onProgress
    );
    title = extracted.title;
    author = extracted.author;
    extractedPdfPages = extracted.pages;
  } else {
    const { parseEpubFile } = await import('./epubParser');
    const parsed = await parseEpubFile(buffer, fallbackTitle, onProgress);
    title = parsed.title;
    author = parsed.author;

    onProgress?.(88, 'Dzielenie na posty...');
    const workerRes = await runTextPipelineWorker({
      type: 'process-chapters',
      chapters: parsed.chapters,
    });
    if (workerRes.type !== 'success') {
      throw new Error('Nieoczekiwana odpowiedź workera dzielenia.');
    }
    drafts = workerRes.posts;
  }

  if (drafts.length === 0 && extractedPdfPages.length === 0) {
    throw new BookImportError(
      'EMPTY_BOOK',
      'Nie udało się wyodrębnić treści z tego pliku.'
    );
  }

  let storedBuffer = buffer;
  let compressionNotice: string | undefined;

  if (format === 'pdf') {
    const { compressPdfIfNeeded } = await import('./pdfCompressor');
    const compression = await compressPdfIfNeeded(buffer, {
      thresholdBytes: PDF_COMPRESSION_THRESHOLD_BYTES,
      targetMaxBytes: remainingBytes,
      onProgress,
    });
    storedBuffer = compression.buffer;
    if (compression.wasCompressed) {
      compressionNotice = `Skompresowano plik PDF (${formatMegabytes(compression.originalBytes)} → ${formatMegabytes(compression.compressedBytes)}).${compression.rasterized ? ' Strony zapisano jako obrazy; tekst i odnośniki w PDF nie będą aktywne.' : ''}`;
    }
  }

  // Verify final stored file size fits in user's 50 MB quota
  assertCanAddBookWithSize(existingBooks, storedBuffer.byteLength, fileHash);

  onProgress?.(
    96,
    session.userId
      ? 'Zapisywanie książki na koncie...'
      : 'Zapisywanie książki na urządzeniu...'
  );

  const now = Date.now();
  const bookId = crypto.randomUUID();
  const preferredView: BookViewMode = format === 'pdf' ? 'original' : 'text';

  const originalPages =
    format === 'pdf' && extractedPdfPages.length > 0
      ? buildOriginalPageDrafts(bookId, extractedPdfPages)
      : [];

  const mimeType =
    format === 'pdf' ? 'application/pdf' : 'application/epub+zip';
  const sourceFile: SourceFileRecord = {
    bookId,
    mimeType,
    blob: new Blob([storedBuffer], { type: mimeType }),
    createdAt: now,
  };

  const book: Book = {
    id: bookId,
    title,
    author,
    format,
    fileHash,
    fileSize: storedBuffer.byteLength,
    totalPosts: drafts.length,
    readCount: 0,
    bookmarkedCount: 0,
    originalPageCount:
      originalPages.length > 0 ? originalPages.length : undefined,
    originalReadCount: originalPages.length > 0 ? 0 : undefined,
    originalBookmarkedCount: originalPages.length > 0 ? 0 : undefined,
    preferredView,
    coverColor: pickCoverColor(title + fileHash),
    createdAt: now,
    lastReadAt: now,
  };

  const posts: Post[] = drafts.map((d) => ({
    id: `${bookId}:${d.index}`,
    bookId,
    index: d.index,
    content: d.content,
    chapterTitle: d.chapterTitle,
    chapterIndex: d.chapterIndex,
    isRead: false,
    bookmarked: false,
  }));

  assertReadingSession(session);
  if (session.userId) {
    await saveNewCloudBook(book, sourceFile);
    assertReadingSession(session);
    batchSessionChanges(() => {
      db.books.put(book);
      db.posts.bulkAdd(posts);
      db.originalPages.bulkAdd(originalPages);
      db.sourceFiles.put(sourceFile);
    });
    scheduleAccountCacheSync(session.userId, { syncSourceFiles: true });
  } else {
    await saveGuestBook(book, posts, originalPages, sourceFile);
  }

  onProgress?.(100, 'Gotowe!');
  return { book, notice: compressionNotice };
}

/**
 * Reconstructs a book in session memory from a PDF/EPUB Blob downloaded from
 * Supabase Storage while preserving the cloud metadata (bookId, fileHash, title, etc.).
 */
export async function importBookFromCloudBlob(
  blob: Blob,
  seed: CloudBookSeed
): Promise<Book> {
  const account = requireAccountSession();
  const buffer = await blob.arrayBuffer();
  let extractedPdfPages: PdfExtractedPage[] = [];
  let drafts: RawPostDraft[] = [];

  if (seed.format === 'pdf') {
    const { extractPdfInWorker } = await import('./pdfParser');
    const extracted = await extractPdfInWorker(buffer, seed.title);
    extractedPdfPages = extracted.pages;
  } else {
    const { parseEpubFile } = await import('./epubParser');
    const parsed = await parseEpubFile(buffer, seed.title);
    const workerRes = await runTextPipelineWorker({
      type: 'process-chapters',
      chapters: parsed.chapters,
    });
    if (workerRes.type === 'success') {
      drafts = workerRes.posts;
    }
  }

  const bookId = seed.bookId;
  const preferredView: BookViewMode =
    seed.preferredView ?? (seed.format === 'pdf' ? 'original' : 'text');

  const originalPages =
    seed.format === 'pdf' && extractedPdfPages.length > 0
      ? buildOriginalPageDrafts(bookId, extractedPdfPages)
      : [];

  const mimeType =
    seed.format === 'pdf' ? 'application/pdf' : 'application/epub+zip';
  const sourceFile: SourceFileRecord = {
    bookId,
    mimeType,
    blob: new Blob([buffer], { type: mimeType }),
    createdAt: seed.createdAt,
  };

  const book: Book = {
    id: bookId,
    title: seed.title,
    author: seed.author,
    format: seed.format,
    fileHash: seed.fileHash,
    fileSize: buffer.byteLength,
    totalPosts: drafts.length,
    readCount: 0,
    bookmarkedCount: 0,
    originalPageCount:
      originalPages.length > 0 ? originalPages.length : undefined,
    originalReadCount: originalPages.length > 0 ? 0 : undefined,
    originalBookmarkedCount: originalPages.length > 0 ? 0 : undefined,
    preferredView,
    coverColor: seed.coverColor || pickCoverColor(seed.title + seed.fileHash),
    createdAt: seed.createdAt,
    lastReadAt: seed.lastReadAt,
  };

  const posts: Post[] = drafts.map((d) => ({
    id: `${bookId}:${d.index}`,
    bookId,
    index: d.index,
    content: d.content,
    chapterTitle: d.chapterTitle,
    chapterIndex: d.chapterIndex,
    isRead: false,
    bookmarked: false,
  }));

  assertAccountSession(account);
  batchSessionChanges(() => {
    db.books.put(book);
    db.posts.where('bookId').equals(bookId).delete();
    db.originalPages.where('bookId').equals(bookId).delete();
    db.posts.bulkAdd(posts);
    db.originalPages.bulkAdd(originalPages);
    db.sourceFiles.put(sourceFile);
  });

  return book;
}
