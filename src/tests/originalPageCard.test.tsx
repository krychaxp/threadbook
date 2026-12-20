import { Blob as NodeBlob } from 'node:buffer';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BottomNav, type PdfBottomBarActions } from '../components/BottomNav';
import { LibraryView } from '../components/LibraryView';
import { OriginalPageCard } from '../components/OriginalPageCard';
import { OriginalPagesView } from '../components/OriginalPagesView';
import { PostCard } from '../components/PostCard';
import { ProfileView } from '../components/ProfileView';
import { useReaderFocus } from '../lib/useReaderFocus';
import type { Book, OriginalPage, SourceFileRecord } from '../types/book';
import {
  DEFAULT_READER_SETTINGS,
  db,
  setAccountSession,
} from '../db/sessionStore';
import {
  setOriginalPageReadStatus,
  setPostReadStatus,
  toggleOriginalPageBookmark,
} from '../db/database';

const mocks = vi.hoisted(() => ({
  openPdfDocumentFromBlob: vi.fn(),
}));

vi.mock('../lib/pdfPageRenderer', () => ({
  openPdfDocumentFromBlob: mocks.openPdfDocumentFromBlob,
  renderPdfPageToCanvas: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../db/database', async () => {
  const actual =
    await vi.importActual<typeof import('../db/database')>('../db/database');
  return {
    ...actual,
    setOriginalPageReadStatus: vi.fn(),
    toggleOriginalPageBookmark: vi.fn(),
    setPostReadStatus: vi.fn().mockResolvedValue(undefined),
    addPostNote: vi.fn(),
    deletePostNote: vi.fn(),
    togglePostBookmark: vi.fn(),
    updatePostNote: vi.fn(),
  };
});

let container: HTMLDivElement;
let root: Root;

function FocusReader({
  children,
  readerKey = 'book-1',
}: {
  children?: ReactNode;
  readerKey?: string | null;
}) {
  const ref = useReaderFocus(readerKey);
  return (
    <div ref={ref} data-testid="reader">
      {children}
    </div>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  setAccountSession(null);
  db.books.clear();
  db.originalPages.clear();
  db.notes.clear();
  db.sourceFiles.clear();
  vi.mocked(setOriginalPageReadStatus).mockResolvedValue(undefined);
  vi.mocked(toggleOriginalPageBookmark).mockResolvedValue(true);
  mocks.openPdfDocumentFromBlob.mockResolvedValue({
    doc: { numPages: 50 } as unknown as PDFDocumentProxy,
    destroy: vi.fn().mockResolvedValue(undefined),
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

async function renderGesturePage(isRead = false) {
  await act(async () => {
    root.render(
      <FocusReader>
        <OriginalPageCard
          page={{ ...makePage(2), isRead }}
          pdfDoc={null}
          invertPages={false}
          isHighlighted={false}
          registerPageRef={vi.fn()}
        />
        <button type="button" data-reader-chrome>
          Kontrolka
        </button>
      </FocusReader>
    );
  });
  return container.querySelector<HTMLElement>(
    '[title="Kliknij dwukrotnie, aby oznaczyć stronę jako przeczytaną"]'
  )!;
}

function pointer(
  target: HTMLElement,
  type: string,
  time: number,
  x = 100,
  y = 100,
  isPrimary = true
) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, {
    pointerType: { value: 'touch' },
    pointerId: { value: isPrimary ? 1 : 2 },
    isPrimary: { value: isPrimary },
    clientX: { value: x },
    clientY: { value: y },
    timeStamp: { value: time },
  });
  target.dispatchEvent(event);
}

describe('OriginalPageCard read gesture', () => {
  it('marks only this page as read on double click, with confirmation after saving', async () => {
    const body = await renderGesturePage();
    await act(async () => {
      body.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(setOriginalPageReadStatus).toHaveBeenCalledExactlyOnceWith(
      'book-1:page:2',
      true
    );
    expect(body.querySelector('.animate-pop-check')).not.toBeNull();
  });

  it('keeps an already checked page checked on double click and renders no floating rail buttons over the page', async () => {
    const body = await renderGesturePage(true);
    expect(container.querySelectorAll('article button')).toHaveLength(0);
    await act(async () => {
      body.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(setOriginalPageReadStatus).not.toHaveBeenCalled();
  });

  it('recognizes two nearby touch taps and ignores the duplicate native dblclick', async () => {
    const body = await renderGesturePage();
    await act(async () => {
      pointer(body, 'pointerdown', 100);
      pointer(body, 'pointerup', 150);
    });
    expect(setOriginalPageReadStatus).not.toHaveBeenCalled();
    await act(async () => {
      pointer(body, 'pointerdown', 250, 105, 104);
      pointer(body, 'pointerup', 300, 105, 104);
    });
    // The save has resolved before some touch browsers emit dblclick.
    await act(async () => {
      const event = new MouseEvent('dblclick', { bubbles: true });
      Object.defineProperty(event, 'timeStamp', { value: 310 });
      body.dispatchEvent(event);
    });
    expect(setOriginalPageReadStatus).toHaveBeenCalledTimes(1);
  });

  it.each([
    'scroll',
    'cancel',
    'pinch',
    'long press',
    'distant taps',
    'slow taps',
  ])('does not interpret %s as a double tap', async (gesture) => {
    const body = await renderGesturePage();
    await act(async () => {
      pointer(body, 'pointerdown', 100);
      if (gesture === 'scroll') pointer(body, 'pointermove', 120, 100, 150);
      if (gesture === 'cancel') pointer(body, 'pointercancel', 120);
      if (gesture === 'pinch')
        pointer(body, 'pointerdown', 120, 110, 110, false);
      pointer(body, 'pointerup', gesture === 'long press' ? 600 : 150);
      const time =
        gesture === 'long press' || gesture === 'slow taps' ? 800 : 250;
      const x = gesture === 'distant taps' ? 200 : 100;
      pointer(body, 'pointerdown', time, x);
      pointer(body, 'pointerup', time + 50, x);
    });
    expect(setOriginalPageReadStatus).not.toHaveBeenCalled();
  });

  it('does not show a successful check when saving fails', async () => {
    vi.mocked(setOriginalPageReadStatus).mockRejectedValueOnce(
      new Error('offline')
    );
    const body = await renderGesturePage();
    await act(async () => {
      body.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(body.querySelector('.animate-pop-check')).toBeNull();
  });

  it('does not mark a page when double clicking chrome controls outside the page', async () => {
    await renderGesturePage();
    await act(async () => {
      for (const button of container.querySelectorAll('button')) {
        button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      }
    });
    expect(setOriginalPageReadStatus).not.toHaveBeenCalled();
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('reader hold to focus', () => {
  it('hides chrome only after holding, restores on release outside the page, and consumes synthetic double clicks', async () => {
    vi.useFakeTimers();
    const body = await renderGesturePage();
    const reader = container.querySelector('[data-testid="reader"]')!;
    pointer(body, 'pointerdown', 100);
    vi.advanceTimersByTime(399);
    expect(reader.hasAttribute('data-reader-focus')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(reader.getAttribute('data-reader-focus')).toBe('true');
    await act(async () => {
      pointer(document.body, 'pointerup', 550);
      body.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(reader.hasAttribute('data-reader-focus')).toBe(false);
    expect(setOriginalPageReadStatus).not.toHaveBeenCalled();
  });

  it.each([
    'quick tap',
    'scroll',
    'cancel',
    'second finger',
    'mouse',
    'control',
  ])('does not activate focus for %s', async (gesture) => {
    vi.useFakeTimers();
    const body = await renderGesturePage();
    const target =
      gesture === 'control' ? container.querySelector('button')! : body;
    if (gesture === 'mouse') {
      target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    } else {
      pointer(target, 'pointerdown', 100);
    }
    if (gesture === 'quick tap') pointer(body, 'pointerup', 150);
    if (gesture === 'scroll') pointer(body, 'pointermove', 150, 100, 150);
    if (gesture === 'cancel') pointer(body, 'pointercancel', 150);
    if (gesture === 'second finger')
      pointer(body, 'pointerdown', 150, 110, 110, false);
    vi.advanceTimersByTime(500);
    expect(container.querySelector('[data-reader-focus]')).toBeNull();
  });

  it.each([
    'scroll',
    'pointercancel',
    'blur',
    'visibilitychange',
    'second finger',
  ])('restores controls when an active hold ends with %s', async (reason) => {
    vi.useFakeTimers();
    const body = await renderGesturePage();
    pointer(body, 'pointerdown', 100);
    vi.advanceTimersByTime(400);
    expect(container.querySelector('[data-reader-focus]')).not.toBeNull();
    if (reason === 'pointercancel') pointer(body, reason, 550);
    else if (reason === 'second finger')
      pointer(body, 'pointerdown', 550, 110, 110, false);
    else if (reason === 'visibilitychange')
      document.dispatchEvent(new Event(reason));
    else window.dispatchEvent(new Event(reason));
    expect(container.querySelector('[data-reader-focus]')).toBeNull();
  });

  it('suppresses the touch context menu without suppressing the desktop context menu', async () => {
    vi.useFakeTimers();
    const body = await renderGesturePage();
    const desktopMenu = new Event('contextmenu', {
      bubbles: true,
      cancelable: true,
    });
    body.dispatchEvent(desktopMenu);
    expect(desktopMenu.defaultPrevented).toBe(false);
    pointer(body, 'pointerdown', 100);
    const touchMenu = new Event('contextmenu', {
      bubbles: true,
      cancelable: true,
    });
    body.dispatchEvent(touchMenu);
    expect(touchMenu.defaultPrevented).toBe(true);
  });

  it('cleans up a held page when leaving the reader', async () => {
    vi.useFakeTimers();
    const body = await renderGesturePage();
    pointer(body, 'pointerdown', 100);
    vi.advanceTimersByTime(400);
    await act(async () => root.render(<FocusReader readerKey={null} />));
    expect(container.querySelector('[data-reader-focus]')).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(container.querySelector('[data-reader-focus]')).toBeNull();
  });

  it('focuses text posts without changing read status, and keeps ordinary double taps working', async () => {
    vi.useFakeTimers();
    await act(async () =>
      root.render(
        <FocusReader>
          <PostCard
            post={{
              id: 'post-1',
              bookId: 'book-1',
              index: 0,
              content: 'Treść książki',
              chapterTitle: 'Rozdział 1',
              chapterIndex: 0,
              isRead: false,
              bookmarked: false,
            }}
            totalPosts={1}
            notes={[]}
            bookInitial="K"
            bookColor="#123456"
            settings={{
              id: 'reader-settings',
              theme: 'light',
              fontSize: 'md',
              lineSpacing: 'normal',
              showThreadLines: true,
            }}
            showChapterHeader={true}
            connectToNext={false}
            isResumeTarget={false}
            isHighlighted={false}
            highlightedNoteId={null}
            registerPostRef={vi.fn()}
          />
        </FocusReader>
      )
    );
    const body = container.querySelector<HTMLElement>('[data-reader-page]')!;
    pointer(body, 'pointerdown', 100);
    vi.advanceTimersByTime(400);
    expect(container.querySelector('[data-reader-focus]')).not.toBeNull();
    await act(async () => {
      pointer(body, 'pointerup', 550);
      body.dispatchEvent(new Event('touchend', { bubbles: true }));
      body.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(setPostReadStatus).not.toHaveBeenCalled();
    expect(container.querySelector('[data-reader-focus]')).toBeNull();
    vi.advanceTimersByTime(600);
    await act(async () =>
      body.dispatchEvent(new Event('touchend', { bubbles: true }))
    );
    vi.advanceTimersByTime(100);
    await act(async () =>
      body.dispatchEvent(new Event('touchend', { bubbles: true }))
    );
    expect(setPostReadStatus).toHaveBeenCalledExactlyOnceWith('post-1', true);
  });

  it('yields right-side long press to audiobook 2x boost while audiobook is playing', async () => {
    vi.useFakeTimers();
    await act(async () =>
      root.render(
        <FocusReader readerKey="book-1">
          <div data-reader-page>Strona tekstu</div>
        </FocusReader>
      )
    );
    const body = container.querySelector<HTMLElement>('[data-reader-page]')!;
    document.documentElement.dataset.audiobookPlaying = 'true';
    try {
      const rightX = Math.round(window.innerWidth * 0.85);
      const leftX = Math.round(window.innerWidth * 0.2);

      body.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          clientX: rightX,
          clientY: 200,
        })
      );
      vi.advanceTimersByTime(450);
      expect(container.querySelector('[data-reader-focus]')).toBeNull();
      window.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          clientX: rightX,
          clientY: 200,
        })
      );

      body.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 2,
          pointerType: 'touch',
          isPrimary: true,
          clientX: leftX,
          clientY: 200,
        })
      );
      vi.advanceTimersByTime(450);
      expect(container.querySelector('[data-reader-focus]')).not.toBeNull();
    } finally {
      delete document.documentElement.dataset.audiobookPlaying;
    }
  });
});

function makePage(pageNumber: number): OriginalPage {
  return {
    id: `book-1:page:${pageNumber}`,
    bookId: 'book-1',
    pageNumber,
    isRead: false,
    bookmarked: false,
  };
}

function makeBook(pageCount = 20): Book {
  return {
    id: 'book-1',
    title: 'Testowa Książka',
    author: 'Autor',
    format: 'pdf',
    fileHash: 'hash-1',
    fileSize: 1024,
    totalPosts: 0,
    readCount: 0,
    bookmarkedCount: 0,
    originalPageCount: pageCount,
    originalReadCount: 0,
    originalBookmarkedCount: 0,
    preferredView: 'original',
    coverColor: '#1d4ed8',
    createdAt: 1000,
    lastReadAt: 2000,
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

describe('BottomNav Variant 3 & LibraryView add button', () => {
  it('keeps Profile at the right end of the PDF navigation', async () => {
    const onOpenComments = vi.fn();
    const onToggleBookmark = vi.fn();
    const onOpenQuiz = vi.fn();
    const onHome = vi.fn();
    const onOpenProfile = vi.fn();

    await act(async () => {
      root.render(
        <BottomNav
          isLibrary={true}
          isProfile={false}
          isPdfReader={false}
          addBookOpen={false}
          hasActiveFilters={false}
          onHome={onHome}
          onOpenProfile={onOpenProfile}
        />
      );
    });

    expect(container.querySelectorAll('nav a, nav button')).toHaveLength(2);
    expect(container.querySelector('[aria-label="Dodaj książkę"]')).toBeNull();

    const pdfActions: PdfBottomBarActions = {
      pageId: 'book-1:page:2',
      bookmarked: true,
      commentsCount: 3,
      hasQuiz: false,
      disabled: false,
      onOpenComments,
      onToggleBookmark,
      onOpenQuiz,
    };

    await act(async () => {
      root.render(
        <BottomNav
          isLibrary={false}
          isProfile={false}
          isPdfReader={true}
          addBookOpen={false}
          hasActiveFilters={false}
          pdfActions={pdfActions}
          onHome={onHome}
          onOpenProfile={onOpenProfile}
        />
      );
    });

    const items = Array.from(container.querySelectorAll('nav a, nav button'));
    expect(items.map((el) => el.getAttribute('aria-label'))).toEqual([
      'Główna',
      'Test — sprawdź, co zapamiętałeś ze strony',
      'Komentarze do strony (3)',
      'Usuń zakładkę strony',
      'Profil, ustawienia i filtry',
    ]);
    expect(items.map((el) => el.textContent?.trim())).toEqual([
      'Główna',
      'Test',
      '3Komentarze',
      'Zapisana',
      'Profil',
    ]);

    await act(async () => {
      (items[1] as HTMLButtonElement).click();
      (items[2] as HTMLButtonElement).click();
      (items[3] as HTMLButtonElement).click();
      (items[4] as HTMLAnchorElement).click();
    });

    expect(onOpenQuiz).toHaveBeenCalledTimes(1);
    expect(onOpenComments).toHaveBeenCalledTimes(1);
    expect(onToggleBookmark).toHaveBeenCalledTimes(1);
    expect(onOpenProfile).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(
        <BottomNav
          isLibrary={false}
          isProfile={false}
          isPdfReader={true}
          addBookOpen={false}
          hasActiveFilters={false}
          pdfActions={{
            ...pdfActions,
            bookmarked: false,
            commentsCount: 0,
          }}
          onHome={onHome}
          onOpenProfile={onOpenProfile}
        />
      );
    });

    const unbookmarkedItems = Array.from(
      container.querySelectorAll('nav a, nav button')
    );
    expect(unbookmarkedItems.map((el) => el.textContent?.trim())).toEqual([
      'Główna',
      'Test',
      'Komentarze',
      'Zapisz',
      'Profil',
    ]);
  });

  it('places the Add Book button inside LibraryView header even when books exist', async () => {
    const onAddBook = vi.fn();
    await act(async () => {
      root.render(
        <LibraryView
          books={[makeBook(10)]}
          onOpenBook={vi.fn()}
          onAddBook={onAddBook}
          onNotify={vi.fn()}
        />
      );
    });

    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Dodaj książkę')
    );
    expect(addBtn).toBeTruthy();

    await act(async () => {
      addBtn!.click();
    });
    expect(onAddBook).toHaveBeenCalledTimes(1);
  });
});

describe('OriginalPagesView quick page overlay & scroll direction', () => {
  it('navigates slides and updates the floating read toggle and bottom actions for the active page', async () => {
    const book = makeBook(20);
    const pages = Array.from({ length: 20 }, (_, i) => makePage(i + 1));
    db.books.put(book);
    db.originalPages.bulkAdd(pages);
    db.sourceFiles.put(makeSource(book.id));
    vi.mocked(setOriginalPageReadStatus).mockImplementation(
      async (pageId, isRead) => {
        db.originalPages.update(pageId, { isRead });
      }
    );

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
    const scrollToSpy = vi.fn();
    Element.prototype.scrollTo = scrollToSpy;

    let latestActions: PdfBottomBarActions | null = null;

    try {
      await act(async () => {
        root.render(
          <OriginalPagesView
            book={book}
            settings={DEFAULT_READER_SETTINGS}
            filter="all"
            onChangeFilter={vi.fn()}
            onBottomBarActionsChange={(actions) => {
              latestActions = actions;
            }}
          />
        );
      });

      expect(latestActions).not.toBeNull();
      expect(latestActions!.pageId).toBe('book-1:page:1');

      const readToggle = container.querySelector<HTMLButtonElement>(
        'main button[aria-label="Przeczytana strona"]'
      )!;
      expect(readToggle.getAttribute('aria-pressed')).toBe('false');
      expect(readToggle.classList.contains('bg-red-700')).toBe(true);
      expect(readToggle.closest('[data-scroll-direction]')).toBeNull();

      // First-unread button lives directly in the header even when the overlay is collapsed
      const header = container.querySelector('header')!;
      const firstUnreadBtn = header.querySelector<HTMLButtonElement>(
        'button[aria-label="Idź do pierwszej nieprzeczytanej strony"]'
      )!;
      expect(firstUnreadBtn).not.toBeNull();
      expect(firstUnreadBtn.disabled).toBe(true);

      // Overlay is collapsed by default
      expect(
        container.querySelector('[aria-label="Szybka nawigacja po stronach"]')
      ).toBeNull();

      const toggleBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Strony PDF"]'
      )!;
      expect(toggleBtn).not.toBeNull();

      await act(async () => {
        toggleBtn.click();
      });

      const region = container.querySelector(
        '[aria-label="Szybka nawigacja po stronach"]'
      )!;
      expect(region).not.toBeNull();

      const navButtons = Array.from(region.querySelectorAll('button'));
      expect(navButtons.map((b) => b.getAttribute('aria-label'))).toEqual([
        'Idź do początku',
        'Cofnij się o 10 stron',
        'Cofnij się o stronę',
        'Idź stronę do przodu',
        'Skocz o 10 stron',
        'Skocz na koniec',
      ]);

      // On first page (unread): backward and header first-unread buttons disabled, forward enabled
      expect(navButtons[0].disabled).toBe(true);
      expect(navButtons[1].disabled).toBe(true);
      expect(navButtons[2].disabled).toBe(true);
      expect(firstUnreadBtn.disabled).toBe(true);
      expect(navButtons[3].disabled).toBe(false);
      expect(navButtons[4].disabled).toBe(false);
      expect(navButtons[5].disabled).toBe(false);

      // Jump +10 stays open and updates active page & bottom bar actions
      await act(async () => {
        navButtons[4].click();
      });
      expect(container.textContent).toContain('Strona 11 z 20');
      expect(latestActions!.pageId).toBe('book-1:page:11');
      expect(firstUnreadBtn.disabled).toBe(false);
      expect(
        container.querySelector('[aria-label="Szybka nawigacja po stronach"]')
      ).not.toBeNull();

      // Mark pages 1-3 as read and click the header circle button -> jumps to lowest unread (page 4)
      await act(async () => {
        db.originalPages.update('book-1:page:1', { isRead: true });
        db.originalPages.update('book-1:page:2', { isRead: true });
        db.originalPages.update('book-1:page:3', { isRead: true });
      });
      await act(async () => {
        firstUnreadBtn.click();
      });
      expect(container.textContent).toContain('Strona 4 z 20');
      expect(latestActions!.pageId).toBe('book-1:page:4');
      expect(firstUnreadBtn.disabled).toBe(true);

      // Jump to end disables forward buttons and re-enables header first-unread button
      await act(async () => {
        navButtons[5].click();
      });
      expect(container.textContent).toContain('Strona 20 z 20');
      expect(firstUnreadBtn.disabled).toBe(false);
      expect(navButtons[3].disabled).toBe(true);
      expect(navButtons[4].disabled).toBe(true);
      expect(navButtons[5].disabled).toBe(true);

      // Both controls update the active page after navigation.
      await act(async () => {
        readToggle.click();
        latestActions!.onToggleBookmark();
      });
      expect(setOriginalPageReadStatus).toHaveBeenCalledWith(
        'book-1:page:20',
        true
      );
      expect(toggleOriginalPageBookmark).toHaveBeenCalledWith('book-1:page:20');
      expect(readToggle.getAttribute('aria-pressed')).toBe('true');
      expect(readToggle.classList.contains('bg-green-700')).toBe(true);

      await act(async () => {
        readToggle.click();
      });
      expect(setOriginalPageReadStatus).toHaveBeenLastCalledWith(
        'book-1:page:20',
        false
      );

      // Escape dismisses the quick page overlay
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(
        container.querySelector('[aria-label="Szybka nawigacja po stronach"]')
      ).toBeNull();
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

  it('supports horizontal scroll mode via settings.pdfScrollDirection and ArrowLeft/ArrowRight', async () => {
    let reducedMotion = false;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
    }));
    const book = makeBook(5);
    const pages = Array.from({ length: 5 }, (_, i) => makePage(i + 1));
    db.books.put(book);
    db.originalPages.bulkAdd(pages);
    db.sourceFiles.put(makeSource(book.id));

    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth'
    );
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return 400;
      },
    });
    const scrollToSpy = vi.fn();
    Element.prototype.scrollTo = scrollToSpy;

    try {
      await act(async () => {
        root.render(
          <OriginalPagesView
            book={book}
            settings={{
              ...DEFAULT_READER_SETTINGS,
              pdfScrollDirection: 'horizontal',
            }}
            filter="all"
            onChangeFilter={vi.fn()}
          />
        );
      });

      const scroller = container.querySelector<HTMLDivElement>(
        '[data-scroll-direction="horizontal"]'
      );
      expect(scroller).not.toBeNull();
      expect(scroller!.className).toContain('snap-x');
      expect(scroller!.className).toContain('flex-row');

      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight' })
        );
      });

      expect(scrollToSpy).toHaveBeenCalledWith({
        left: 400,
        behavior: 'smooth',
      });
      expect(container.textContent).toContain('Strona 2 z 5');

      scroller!.scrollLeft = 400;
      reducedMotion = true;
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight' })
        );
      });
      expect(scrollToSpy).toHaveBeenLastCalledWith({
        left: 800,
        behavior: 'instant',
      });
      expect(container.textContent).toContain('Strona 3 z 5');
    } finally {
      if (originalClientWidth) {
        Object.defineProperty(
          HTMLElement.prototype,
          'clientWidth',
          originalClientWidth
        );
      }
    }
  });

  it('exposes separate app theme and PDF page colors alongside the reading settings', async () => {
    const onUpdate = vi.fn();
    await act(async () => {
      root.render(
        <ProfileView
          settings={DEFAULT_READER_SETTINGS}
          activeBook={null}
          activeView="original"
          isOffline={false}
          onUpdate={onUpdate}
        >
          <div />
        </ProfileView>
      );
    });

    const changeSelect = async (name: string, value: string) => {
      const select = container.querySelector<HTMLSelectElement>(
        `select[name="${name}"]`
      );
      expect(select).not.toBeNull();
      const label = container.querySelector(`label[for="${select!.id}"]`);
      expect(label).not.toBeNull();

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLSelectElement.prototype,
          'value'
        )?.set;
        setter?.call(select, value);
        select!.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };

    await changeSelect('theme', 'light');
    expect(onUpdate).toHaveBeenLastCalledWith({ theme: 'light' });

    await changeSelect('pdfPageColors', 'inverted');
    expect(onUpdate).toHaveBeenLastCalledWith({ pdfPageColors: 'inverted' });

    const pageColorsSelect = container.querySelector<HTMLSelectElement>(
      'select[name="pdfPageColors"]'
    )!;
    expect(
      Array.from(pageColorsSelect.options, (option) => option.text)
    ).toEqual(['taki jaki jest', 'przeciwne kolory']);
    const pageColorsHintId = pageColorsSelect.getAttribute('aria-describedby');
    expect(pageColorsHintId).toBeTruthy();
    expect(document.getElementById(pageColorsHintId!)?.textContent).toContain(
      'wyłącznie wygląd oryginalnych stron PDF'
    );

    await changeSelect('pdfScrollDirection', 'horizontal');
    expect(onUpdate).toHaveBeenLastCalledWith({
      pdfScrollDirection: 'horizontal',
    });

    const pdfScrollSelect = container.querySelector<HTMLSelectElement>(
      'select[name="pdfScrollDirection"]'
    );
    const hintId = pdfScrollSelect?.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    expect(document.getElementById(hintId!)?.textContent).toContain(
      'Zmienia kierunek gestu przesuwania oryginalnych stron PDF'
    );

    await changeSelect('fontSize', 'lg');
    expect(onUpdate).toHaveBeenLastCalledWith({ fontSize: 'lg' });

    await changeSelect('lineSpacing', 'relaxed');
    expect(onUpdate).toHaveBeenLastCalledWith({ lineSpacing: 'relaxed' });

    await act(async () => {
      root.render(
        <ProfileView
          settings={{
            ...DEFAULT_READER_SETTINGS,
            theme: 'dark',
            pdfPageColors: 'inverted',
          }}
          activeBook={null}
          activeView="original"
          isOffline={false}
          onUpdate={onUpdate}
        >
          <div />
        </ProfileView>
      );
    });
    expect(pageColorsSelect.value).toBe('inverted');
    expect(container.querySelector('main .invert')).toBeNull();
  });

  it.each([false, true])(
    'sets inversion=%s only on the PDF canvas and preview',
    async (invertPages) => {
      await act(async () => {
        root.render(
          <OriginalPageCard
            page={makePage(1)}
            pdfDoc={null}
            invertPages={invertPages}
            isHighlighted={false}
            initialPreview={{
              ownerMode: 'guest',
              ownerId: null,
              bookId: 'book-1',
              pageNumber: 1,
              dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
              width: 300,
              height: 400,
              updatedAt: 1,
            }}
            registerPageRef={vi.fn()}
          />
        );
      });

      const img = container.querySelector('img');
      expect(img?.classList.contains('invert')).toBe(invertPages);
      const canvas = container.querySelector('canvas');
      expect(canvas?.classList.contains('invert')).toBe(invertPages);
      expect(container.querySelectorAll('.invert')).toHaveLength(
        invertPages ? 2 : 0
      );
    }
  );
});
