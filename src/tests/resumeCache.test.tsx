import { Blob as NodeBlob } from 'node:buffer';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { IDBFactory } from 'fake-indexeddb';
import type { Session } from '@supabase/supabase-js';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUser: vi.fn(),
  getClaims: vi.fn(),
  openPdfDocumentFromBlob: vi.fn(),
  syncWithCloud: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/lib/supabase/config', () => ({
  isSupabaseConfigured: () => true,
  getSupabaseConfig: () => ({
    url: 'https://example.supabase.co',
    key: 'test-publishable',
  }),
}));

vi.mock('@/lib/supabase/client', () => ({
  getSupabaseBrowserClient: () => ({
    auth: {
      getSession: mocks.getSession,
      getUser: mocks.getUser,
      getClaims: mocks.getClaims,
      signOut: vi.fn().mockResolvedValue({ error: null }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
  }),
}));

vi.mock('../lib/pdfPageRenderer', () => ({
  openPdfDocumentFromBlob: mocks.openPdfDocumentFromBlob,
  renderPdfPageToCanvas: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../lib/cloudSync', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/cloudSync')>(
      '../lib/cloudSync'
    );
  return {
    ...actual,
    syncWithCloud: mocks.syncWithCloud,
  };
});

import {
  DEFAULT_READER_SETTINGS,
  db,
  setAccountSession,
} from '../db/sessionStore';
import { GUEST_DATABASE_NAME, GUEST_DATABASE_VERSION } from '../db/guestStore';
import {
  clearAccountCache,
  getBookResumePosition,
  markPendingLastOpenedBookId,
  readResumeMeta,
  readResumePagePreview,
  recordBookPosition,
  restoreAccountCache,
  RESUME_META_KEY,
  RESUME_PREVIEW_KEY,
  scheduleAccountCacheSync,
  syncResumeMetaSnapshot,
  writeResumePagePreview,
} from '../db/resumeCache';
import { ThreadBookProvider } from '../components/ThreadBookProvider';
import { ReaderView } from '../components/ReaderView';
import { OriginalPagesView } from '../components/OriginalPagesView';
import { FeedView } from '../components/FeedView';
import type { Book, OriginalPage, Post, SourceFileRecord } from '../types/book';

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 'book-1',
    title: 'Testowa Książka',
    author: 'Autor',
    format: 'pdf',
    fileHash: 'hash-1',
    fileSize: 1024,
    totalPosts: 5,
    readCount: 0,
    bookmarkedCount: 0,
    originalPageCount: 20,
    originalReadCount: 0,
    originalBookmarkedCount: 0,
    preferredView: 'original',
    coverColor: '#1d4ed8',
    createdAt: 1000,
    lastReadAt: 2000,
    ...overrides,
  };
}

function makeSource(bookId: string): SourceFileRecord {
  return {
    bookId,
    blob: new NodeBlob(['pdf-bytes'], {
      type: 'application/pdf',
    }) as unknown as Blob,
    mimeType: 'application/pdf',
    createdAt: 1000,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  localStorage.clear();
  window.location.hash = '';
  setAccountSession(null);

  mocks.getSession.mockResolvedValue({ data: { session: null } });
  mocks.getUser.mockResolvedValue({ data: { user: null } });
  mocks.getClaims.mockResolvedValue({ data: null, error: null });
  mocks.syncWithCloud.mockResolvedValue(undefined);
  mocks.openPdfDocumentFromBlob.mockResolvedValue({
    doc: { numPages: 20 } as unknown as PDFDocumentProxy,
    destroy: vi.fn().mockResolvedValue(undefined),
  });

  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  await clearAccountCache();
  setAccountSession(null);
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('resumeCache & instant boot', () => {
  it('persists guest reading positions separately from account sign-in/sign-out', async () => {
    const guestBook = makeBook({ id: 'guest-book' });
    db.books.put(guestBook);
    syncResumeMetaSnapshot(null, [guestBook], {
      ...DEFAULT_READER_SETTINGS,
      lastOpenedBookId: guestBook.id,
    });
    recordBookPosition(guestBook.id, { pageNumber: 12 });
    expect(getBookResumePosition(guestBook.id)?.pageNumber).toBe(12);

    // Sign in to account and then sign out
    setAccountSession('user-1');
    const accountBook = makeBook({ id: 'cloud-book' });
    db.books.put(accountBook);
    syncResumeMetaSnapshot('user-1', [accountBook], {
      ...DEFAULT_READER_SETTINGS,
      lastOpenedBookId: accountBook.id,
    });
    recordBookPosition(accountBook.id, { pageNumber: 7 });
    expect(getBookResumePosition(accountBook.id)?.pageNumber).toBe(7);

    await clearAccountCache();
    setAccountSession(null);

    expect(readResumeMeta()).toBeNull();
    // Guest position is preserved in dedicated storage
    expect(getBookResumePosition(guestBook.id)?.pageNumber).toBe(12);
  });

  it('isolates account cache from guest ThreadBookDB and restores account library offline', async () => {
    setAccountSession('user-1');
    const book = makeBook({ id: 'cloud-1' });
    const pages: OriginalPage[] = [1, 2, 3].map((pageNumber) => ({
      id: `${book.id}:page:${pageNumber}`,
      bookId: book.id,
      pageNumber,
      isRead: pageNumber === 1,
      bookmarked: false,
    }));
    db.books.put(book);
    db.originalPages.bulkAdd(pages);
    db.settings.put({
      ...DEFAULT_READER_SETTINGS,
      lastOpenedBookId: book.id,
    });
    db.sourceFiles.put(makeSource(book.id));

    scheduleAccountCacheSync('user-1', { syncSourceFiles: true });
    // Flush queued cache write
    await restoreAccountCache('user-1').catch(() => false);

    // Guest DB must never receive account books
    const guestDb = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(GUEST_DATABASE_NAME, GUEST_DATABASE_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('books')) {
          req.result.createObjectStore('books', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const guestBooks = await new Promise<Book[]>((resolve, reject) => {
      const tx = guestDb.transaction('books', 'readonly');
      const getAll = tx.objectStore('books').getAll();
      getAll.onsuccess = () => resolve(getAll.result as Book[]);
      getAll.onerror = () => reject(getAll.error);
    });
    guestDb.close();
    expect(guestBooks).toEqual([]);

    // Clear in-memory store, then restore account cache cleanly
    setAccountSession(null);
    expect(db.books.toArray()).toEqual([]);

    setAccountSession('user-1');
    markPendingLastOpenedBookId(book.id);
    const restored = await restoreAccountCache('user-1');
    expect(restored).toBe(true);
    expect(db.books.toArray().map((b) => b.id)).toEqual(['cloud-1']);
    expect(db.originalPages.toArray()).toHaveLength(3);
    expect(db.sourceFiles.get(book.id)).toBeDefined();
  });

  it('scopes cached page preview strictly to matching owner, book, and page number', () => {
    setAccountSession('user-a');
    writeResumePagePreview({
      bookId: 'book-1',
      pageNumber: 14,
      dataUrl: 'data:image/webp;base64,QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=',
      width: 300,
      height: 450,
    });

    expect(readResumePagePreview('book-1', 14)?.pageNumber).toBe(14);
    expect(readResumePagePreview('book-1', 15)).toBeNull();
    expect(readResumePagePreview('book-2', 14)).toBeNull();

    setAccountSession('user-b');
    expect(readResumePagePreview('book-1', 14)).toBeNull();
  });

  it('renders the resumed PDF page and cached preview immediately while auth getSession is still pending', async () => {
    const book = makeBook({ id: 'pdf-1', originalPageCount: 20 });
    localStorage.setItem(
      RESUME_META_KEY,
      JSON.stringify({
        version: 1,
        ownerMode: 'account',
        ownerId: 'user-1',
        settings: {
          ...DEFAULT_READER_SETTINGS,
          theme: 'dark',
          lastOpenedBookId: book.id,
        },
        books: [book],
        positions: {
          [book.id]: { pageNumber: 14, updatedAt: 5000 },
        },
        updatedAt: 5000,
      })
    );
    localStorage.setItem(
      RESUME_PREVIEW_KEY,
      JSON.stringify({
        ownerMode: 'account',
        ownerId: 'user-1',
        bookId: book.id,
        pageNumber: 14,
        dataUrl: 'data:image/webp;base64,QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=',
        width: 320,
        height: 480,
        updatedAt: 5000,
      })
    );

    // Auth remains pending on cold launch
    mocks.getSession.mockReturnValue(
      new Promise<{ data: { session: Session | null } }>(() => {})
    );

    await act(async () => {
      root.render(
        <ThreadBookProvider>
          <ReaderView />
        </ThreadBookProvider>
      );
    });

    expect(container.textContent).not.toContain('Wczytywanie biblioteki konta');
    expect(container.textContent).toContain('Strona 14 z 20');
    const previewImg = container.querySelector<HTMLImageElement>(
      'img[alt="Strona 14"]'
    );
    expect(previewImg).not.toBeNull();
  });

  it('restores OriginalPagesView synchronously to the exact saved page even when earlier pages are unread', async () => {
    const book = makeBook({ id: 'pdf-exact', originalPageCount: 5 });
    const pages: OriginalPage[] = [1, 2, 3, 4, 5].map((pageNumber) => ({
      id: `${book.id}:page:${pageNumber}`,
      bookId: book.id,
      pageNumber,
      isRead: false,
      bookmarked: false,
    }));
    db.books.put(book);
    db.originalPages.bulkAdd(pages);
    db.sourceFiles.put(makeSource(book.id));
    recordBookPosition(book.id, { pageNumber: 4 });

    // Give the scroller a deterministic height before PDF opens
    const originalClientHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientHeight'
    );
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get() {
        return 800;
      },
    });
    Element.prototype.scrollTo = vi.fn();

    try {
      await act(async () => {
        root.render(
          <OriginalPagesView
            book={book}
            settings={DEFAULT_READER_SETTINGS}
            filter="all"
            onChangeFilter={vi.fn()}
          />
        );
      });

      expect(container.textContent).toContain('Strona 4 z 5');
      const scroller = container.querySelector<HTMLDivElement>(
        '.snap-y.snap-mandatory'
      );
      expect(scroller).not.toBeNull();
      expect(scroller?.scrollTop).toBe(3 * 800);
    } finally {
      if (originalClientHeight) {
        Object.defineProperty(
          HTMLElement.prototype,
          'clientHeight',
          originalClientHeight
        );
      }
    }
  });

  it('restores FeedView synchronously to the exact saved post index with instant scrolling', async () => {
    const book = makeBook({
      id: 'epub-exact',
      format: 'epub',
      preferredView: 'text',
      originalPageCount: undefined,
      totalPosts: 5,
    });
    const posts: Post[] = [0, 1, 2, 3, 4].map((index) => ({
      id: `${book.id}:${index}`,
      bookId: book.id,
      index,
      content: `Akapit ${index + 1}`,
      chapterTitle: 'Rozdział 1',
      chapterIndex: 0,
      isRead: false,
      bookmarked: false,
    }));
    db.books.put(book);
    db.posts.bulkAdd(posts);
    recordBookPosition(book.id, { postIndex: 3 });

    const scrollToSpy = vi.fn();
    vi.stubGlobal('scrollTo', scrollToSpy);
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      const idx = this.getAttribute('data-post-index');
      const top = idx !== null ? Number(idx) * 200 : 0;
      return {
        top,
        bottom: top + 180,
        left: 0,
        right: 400,
        width: 400,
        height: 180,
        x: 0,
        y: top,
        toJSON: () => ({}),
      } as DOMRect;
    };

    try {
      await act(async () => {
        root.render(
          <FeedView
            book={book}
            settings={DEFAULT_READER_SETTINGS}
            filter="all"
            onChangeFilter={vi.fn()}
          />
        );
      });

      expect(scrollToSpy).toHaveBeenCalledWith({
        top: 600 - 12,
        behavior: 'instant',
      });
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
    }
  });
});
