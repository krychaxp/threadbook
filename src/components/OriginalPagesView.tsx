'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import dynamic from 'next/dynamic';
import { useSessionQuery } from '../db/sessionStore';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Bookmark,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsLeftRight,
  ChevronsUpDown,
  Circle,
  FileWarning,
  Loader2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  db,
  resetBookOriginalProgress,
  setOriginalPageReadStatus,
  toggleOriginalPageBookmark,
} from '../db/database';
import {
  getBookResumePosition,
  readResumePagePreview,
  recordBookPosition,
} from '../db/resumeCache';
import type {
  Book,
  FeedFilter,
  Note,
  OriginalPage,
  PdfScrollDirection,
  ReaderSettings,
} from '../types/book';
import { openPdfDocumentFromBlob } from '../lib/pdfPageRenderer';
import { readPdfNarration } from '../lib/pdfNarration';
import { extractPdfPageTextContext } from '../lib/pdfPageText';
import type { AudiobookChunk } from '../lib/localAudiobook';
import { useHasCachedQuiz } from '../lib/quizCache';
import type { PdfBottomBarActions } from './BottomNav';
import { OriginalPageCard } from './OriginalPageCard';
import { LocalAudiobook, type AudiobookControls } from './LocalAudiobook';
import { BookNavigation } from './BookNavigation';
import { ReadingProgressBar } from './ReadingProgressBar';

const PageCommentsModal = dynamic(
  () => import('./PageCommentsModal').then((m) => m.PageCommentsModal),
  { ssr: false }
);
const PageQuizModal = dynamic(
  () => import('./PageQuizModal').then((m) => m.PageQuizModal),
  { ssr: false }
);

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface OriginalPagesViewProps {
  book: Book;
  settings: ReaderSettings;
  filter: FeedFilter;
  onChangeFilter: (filter: FeedFilter) => void;
  onBottomBarActionsChange?: (actions: PdfBottomBarActions | null) => void;
}

function getSlideSize(scroller: HTMLDivElement, isHorizontal: boolean): number {
  return isHorizontal ? scroller.clientWidth : scroller.clientHeight;
}

function getScrollOffset(
  scroller: HTMLDivElement,
  isHorizontal: boolean
): number {
  return isHorizontal ? scroller.scrollLeft : scroller.scrollTop;
}

function scrollToAxisOffset(
  scroller: HTMLDivElement,
  offset: number,
  behavior: ScrollBehavior,
  isHorizontal: boolean
): void {
  const scrollBehavior =
    behavior === 'smooth' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 'instant'
      : behavior;
  scroller.scrollTo(
    isHorizontal
      ? { left: offset, behavior: scrollBehavior }
      : { top: offset, behavior: scrollBehavior }
  );
}

function setScrollImmediate(
  scroller: HTMLDivElement,
  offset: number,
  isHorizontal: boolean
): void {
  if (isHorizontal) {
    scroller.scrollLeft = offset;
    scroller.scrollTop = 0;
  } else {
    scroller.scrollTop = offset;
    scroller.scrollLeft = 0;
  }
}

export function OriginalPagesView({
  book,
  settings,
  filter,
  onChangeFilter: setFilter,
  onBottomBarActionsChange,
}: OriginalPagesViewProps) {
  const scrollDirection: PdfScrollDirection =
    settings.pdfScrollDirection ?? 'vertical';
  const isHorizontal = scrollDirection === 'horizontal';
  const pageNavId = useId();

  const [pageNavOpen, setPageNavOpen] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<{
    number: number;
    noteId?: string;
  } | null>(null);
  const [highlightedNoteId, setHighlightedNoteId] = useState<string | null>(
    null
  );
  const [commentingPage, setCommentingPage] = useState<OriginalPage | null>(
    null
  );
  const [quizPage, setQuizPage] = useState<OriginalPage | null>(null);
  const [highlightedPage, setHighlightedPage] = useState<number | null>(null);
  const playerRef = useRef<AudiobookControls>(null);
  const [audiobookHighlight, setAudiobookHighlight] =
    useState<AudiobookChunk | null>(null);
  const [audiobookScrubberVisible, setAudiobookScrubberVisible] =
    useState(false);
  const [loadedPdf, setLoadedPdf] = useState<{
    sourceKey: string;
    doc: PDFDocumentProxy | null;
    error: string | null;
  } | null>(null);

  const pages = useSessionQuery(
    () => db.originalPages.where('bookId').equals(book.id).sortBy('pageNumber'),
    [book.id]
  );

  const notes = useSessionQuery(
    () => db.notes.where('bookId').equals(book.id).sortBy('createdAt'),
    [book.id]
  );

  const notesByPageId = useMemo(() => {
    const map = new Map<string, Note[]>();
    if (!notes) return map;
    for (const n of notes) {
      const list = map.get(n.postId);
      if (list) {
        list.push(n);
      } else {
        map.set(n.postId, [n]);
      }
    }
    return map;
  }, [notes]);

  const sourceFile = useSessionQuery(
    () => db.sourceFiles.get(book.id),
    [book.id]
  );
  const sourceKey = sourceFile
    ? `${sourceFile.bookId}:${sourceFile.createdAt}`
    : null;

  useEffect(() => {
    if (!sourceFile || !sourceKey) return;

    let cancelled = false;
    let destroySession: (() => Promise<void>) | null = null;

    void openPdfDocumentFromBlob(sourceFile.blob)
      .then((session) => {
        if (cancelled) {
          void session.destroy();
          return;
        }
        destroySession = session.destroy;
        setLoadedPdf({ sourceKey, doc: session.doc, error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadedPdf({
          sourceKey,
          doc: null,
          error:
            err instanceof Error
              ? err.message
              : 'Nie udało się otworzyć oryginalnego pliku PDF.',
        });
      });

    return () => {
      cancelled = true;
      if (destroySession) {
        void destroySession();
      }
    };
  }, [sourceFile, sourceKey]);

  const pdfDoc =
    sourceKey && loadedPdf?.sourceKey === sourceKey ? loadedPdf.doc : null;
  const pdfError =
    sourceKey && loadedPdf?.sourceKey === sourceKey ? loadedPdf.error : null;
  const pdfLoading =
    sourceFile === undefined ||
    (Boolean(sourceKey) && loadedPdf?.sourceKey !== sourceKey);

  useEffect(() => {
    if (!pdfDoc) return;
    void import('./PageCommentsModal').catch(() => {});
  }, [pdfDoc]);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageElementsRef = useRef<Map<number, HTMLElement>>(new Map());
  const autoResumedBookRef = useRef<string | null>(null);
  const snapIdleTimerRef = useRef<number | null>(null);
  const sliderTargetRef = useRef<number | null>(null);
  const lastWheelStepAtRef = useRef(0);
  const savedResumePage = getBookResumePosition(book.id)?.pageNumber;
  const rawInitialResumePage =
    savedResumePage ?? pages?.find((p) => !p.isRead)?.pageNumber ?? 1;
  const initialResumePage = Math.max(
    1,
    book.originalPageCount
      ? Math.min(rawInitialResumePage, book.originalPageCount)
      : rawInitialResumePage
  );
  const [initialPreview] = useState(() =>
    readResumePagePreview(book.id, initialResumePage)
  );
  const activeSlideIndexRef = useRef(Math.max(0, initialResumePage - 1));
  const [activeSlideIndex, setActiveSlideIndex] = useState(
    Math.max(0, initialResumePage - 1)
  );
  const updateActiveSlideIndex = useCallback((index: number) => {
    activeSlideIndexRef.current = index;
    setActiveSlideIndex(index);
  }, []);

  const registerPageRef = useCallback(
    (pageNumber: number, el: HTMLElement | null) => {
      if (el) {
        pageElementsRef.current.set(pageNumber, el);
      } else {
        pageElementsRef.current.delete(pageNumber);
      }
    },
    []
  );

  const unreadCount = useMemo(
    () => (pages ? pages.filter((p) => !p.isRead).length : 0),
    [pages]
  );

  const visiblePages: OriginalPage[] = useMemo(() => {
    if (!pages) return [];
    if (filter === 'all') return pages;
    if (filter === 'bookmarked') return pages.filter((p) => p.bookmarked);
    return pages.filter((p) => !p.isRead);
  }, [pages, filter]);

  const showCompletionSlide = Boolean(
    filter === 'all' && pages && pages.length > 0 && unreadCount === 0
  );
  const totalSlidesCount = visiblePages.length + (showCompletionSlide ? 1 : 0);

  const scrollToSlideIndex = useCallback(
    (index: number, behavior: ScrollBehavior = 'smooth') => {
      const scroller = scrollerRef.current;
      if (!scroller || totalSlidesCount <= 0) return false;
      const slideSize = getSlideSize(scroller, isHorizontal);
      if (slideSize <= 0) return false;

      const clamped = Math.max(0, Math.min(index, totalSlidesCount - 1));
      if (sliderTargetRef.current !== clamped) sliderTargetRef.current = null;
      updateActiveSlideIndex(clamped);

      scrollToAxisOffset(scroller, clamped * slideSize, behavior, isHorizontal);

      return true;
    },
    [totalSlidesCount, isHorizontal, updateActiveSlideIndex]
  );

  const scrollToPageNumber = useCallback(
    (targetPage: number, behavior: ScrollBehavior = 'smooth') => {
      const idx = visiblePages.findIndex((p) => p.pageNumber === targetPage);
      if (idx === -1) return false;
      if (!scrollToSlideIndex(idx, behavior)) return false;

      setHighlightedPage(targetPage);
      window.setTimeout(() => {
        setHighlightedPage((curr) => (curr === targetPage ? null : curr));
      }, 2200);
      return true;
    },
    [visiblePages, scrollToSlideIndex]
  );

  useEffect(() => {
    return () => {
      if (snapIdleTimerRef.current !== null) {
        window.clearTimeout(snapIdleTimerRef.current);
      }
    };
  }, [book.id]);

  // Keep current slide anchored when viewport size or scroll direction changes
  useIsomorphicLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || totalSlidesCount <= 0) return;
    if (autoResumedBookRef.current !== book.id) return;
    const size = getSlideSize(scroller, isHorizontal);
    if (size <= 0) return;
    const clamped = Math.max(
      0,
      Math.min(activeSlideIndexRef.current, totalSlidesCount - 1)
    );
    setScrollImmediate(scroller, clamped * size, isHorizontal);
  }, [book.id, isHorizontal, totalSlidesCount]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const ro = new ResizeObserver(() => {
      const size = getSlideSize(scroller, isHorizontal);
      if (size <= 0 || totalSlidesCount <= 0) return;
      const clamped = Math.max(
        0,
        Math.min(activeSlideIndexRef.current, totalSlidesCount - 1)
      );
      const targetOffset = clamped * size;
      if (
        Math.abs(getScrollOffset(scroller, isHorizontal) - targetOffset) > 2
      ) {
        scrollToAxisOffset(scroller, targetOffset, 'auto', isHorizontal);
      }
    });

    ro.observe(scroller);
    return () => ro.disconnect();
  }, [totalSlidesCount, pdfDoc, isHorizontal]);

  // Auto-resume synchronously before paint to the exact last viewed page (or first unread)
  useIsomorphicLayoutEffect(() => {
    if (!pages || pages.length === 0 || !pdfDoc || visiblePages.length === 0) {
      return;
    }
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (autoResumedBookRef.current === book.id) return;

    autoResumedBookRef.current = book.id;
    const savedPageNumber = getBookResumePosition(book.id)?.pageNumber;
    let targetIdx =
      savedPageNumber !== undefined
        ? visiblePages.findIndex((p) => p.pageNumber === savedPageNumber)
        : -1;
    if (targetIdx === -1) {
      const firstUnread = visiblePages.find((p) => !p.isRead);
      targetIdx = firstUnread ? visiblePages.indexOf(firstUnread) : 0;
    }

    if (targetIdx >= 0) {
      updateActiveSlideIndex(targetIdx);
      const slideSize = getSlideSize(scroller, isHorizontal);
      if (slideSize > 0) {
        setScrollImmediate(scroller, targetIdx * slideSize, isHorizontal);
      }
    }
  }, [
    book.id,
    pages,
    pdfDoc,
    visiblePages,
    isHorizontal,
    updateActiveSlideIndex,
  ]);

  useEffect(() => {
    if (autoResumedBookRef.current !== book.id || filter !== 'all') return;
    if (visiblePages.length === 0) return;
    const clamped = Math.max(
      0,
      Math.min(activeSlideIndex, visiblePages.length - 1)
    );
    const currentPage = visiblePages[clamped];
    if (currentPage) {
      recordBookPosition(book.id, { pageNumber: currentPage.pageNumber });
    }
  }, [book.id, filter, activeSlideIndex, visiblePages]);

  const audiobookPageIndex = audiobookHighlight
    ? visiblePages.findIndex(
        (page) => page.pageNumber === audiobookHighlight.position
      )
    : -1;
  const audiobookPageNumber = audiobookHighlight?.position;
  useIsomorphicLayoutEffect(() => {
    if (audiobookPageNumber === undefined) return;
    if (filter !== 'all') {
      setFilter('all');
      return;
    }
    if (audiobookPageIndex !== -1) {
      scrollToSlideIndex(audiobookPageIndex, 'instant');
    }
  }, [
    audiobookPageNumber,
    audiobookPageIndex,
    filter,
    setFilter,
    scrollToSlideIndex,
  ]);

  useEffect(() => {
    const flushPosition = () => {
      if (autoResumedBookRef.current !== book.id || filter !== 'all') return;
      if (visiblePages.length === 0) return;
      const clamped = Math.max(
        0,
        Math.min(activeSlideIndexRef.current, visiblePages.length - 1)
      );
      const currentPage = visiblePages[clamped];
      if (currentPage) {
        recordBookPosition(book.id, { pageNumber: currentPage.pageNumber });
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushPosition();
    };
    window.addEventListener('pagehide', flushPosition);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      flushPosition();
      window.removeEventListener('pagehide', flushPosition);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [book.id, filter, visiblePages]);

  useEffect(() => {
    if (!pendingNavigation || !pdfDoc) return;
    const frame = requestAnimationFrame(() => {
      if (!scrollToPageNumber(pendingNavigation.number, 'auto')) return;
      const page = visiblePages.find(
        (page) => page.pageNumber === pendingNavigation.number
      );
      if (page && pendingNavigation.noteId) {
        setHighlightedNoteId(pendingNavigation.noteId);
        setCommentingPage(page);
      } else
        pageElementsRef.current
          .get(pendingNavigation.number)
          ?.focus({ preventScroll: true });
      setPendingNavigation(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingNavigation, pdfDoc, visiblePages, scrollToPageNumber]);

  const handleNavigate = (
    number: number,
    noteId?: string,
    nextFilter?: FeedFilter
  ) => {
    if (!pages?.some((page) => page.pageNumber === number)) return;
    if (nextFilter) handleFilterChange(nextFilter);
    else if (!visiblePages.some((page) => page.pageNumber === number))
      handleFilterChange('all');
    setPendingNavigation({ number, noteId });
  };

  // Step exactly 1 whole page per mouse wheel / trackpad gesture
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || totalSlidesCount <= 1) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      let delta = 0;
      if (isHorizontal) {
        delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      } else {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        delta = e.deltaY;
      }
      if (Math.abs(delta) < 2) return;

      e.preventDefault();

      const now = performance.now();
      if (now - lastWheelStepAtRef.current < 420) {
        return;
      }

      const slideSize = getSlideSize(scroller, isHorizontal);
      if (slideSize <= 0) return;

      const currentIndex = Math.round(
        getScrollOffset(scroller, isHorizontal) / slideSize
      );
      const direction = delta > 0 ? 1 : -1;
      const nextIndex = Math.max(
        0,
        Math.min(currentIndex + direction, totalSlidesCount - 1)
      );

      if (nextIndex !== currentIndex) {
        lastWheelStepAtRef.current = now;
        scrollToSlideIndex(nextIndex, 'smooth');
      }
    };

    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, [totalSlidesCount, scrollToSlideIndex, pdfDoc, isHorizontal]);

  // Touch & scrollbar snap enforcement
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || totalSlidesCount <= 0) return;

    const clearSliderTarget = () => {
      sliderTargetRef.current = null;
    };
    const finalizeSettledScroll = () => {
      const slideSize = getSlideSize(scroller, isHorizontal);
      if (slideSize <= 0) return;

      const currentOffset = getScrollOffset(scroller, isHorizontal);
      // A fling can finish after an instant slider jump on mobile. Respect
      // the explicit destination until another gesture takes over.
      const nearestIndex = Math.max(
        0,
        Math.min(
          sliderTargetRef.current ?? Math.round(currentOffset / slideSize),
          totalSlidesCount - 1
        )
      );
      updateActiveSlideIndex(nearestIndex);

      if (Math.abs(currentOffset - nearestIndex * slideSize) > 2) {
        scrollToAxisOffset(
          scroller,
          nearestIndex * slideSize,
          sliderTargetRef.current === null ? 'smooth' : 'instant',
          isHorizontal
        );
      } else if (filter === 'all') {
        playerRef.current?.goToPage(
          visiblePages[nearestIndex]?.pageNumber ?? null
        );
      }
    };

    const onScroll = () => {
      const slideSize = getSlideSize(scroller, isHorizontal);
      if (slideSize > 0 && sliderTargetRef.current === null) {
        updateActiveSlideIndex(
          Math.max(
            0,
            Math.min(
              Math.round(getScrollOffset(scroller, isHorizontal) / slideSize),
              totalSlidesCount - 1
            )
          )
        );
      }

      if (snapIdleTimerRef.current !== null) {
        window.clearTimeout(snapIdleTimerRef.current);
      }
      snapIdleTimerRef.current = window.setTimeout(() => {
        snapIdleTimerRef.current = null;
        finalizeSettledScroll();
      }, 130);
    };

    const onScrollEnd = () => {
      if (snapIdleTimerRef.current !== null) {
        window.clearTimeout(snapIdleTimerRef.current);
        snapIdleTimerRef.current = null;
      }
      finalizeSettledScroll();
    };

    scroller.addEventListener('pointerdown', clearSliderTarget);
    scroller.addEventListener('wheel', clearSliderTarget, { passive: true });
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('scrollend', onScrollEnd);
    return () => {
      clearSliderTarget();
      scroller.removeEventListener('pointerdown', clearSliderTarget);
      scroller.removeEventListener('wheel', clearSliderTarget);
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('scrollend', onScrollEnd);
      if (snapIdleTimerRef.current !== null) {
        window.clearTimeout(snapIdleTimerRef.current);
        snapIdleTimerRef.current = null;
      }
    };
  }, [
    totalSlidesCount,
    updateActiveSlideIndex,
    pdfDoc,
    isHorizontal,
    visiblePages,
    filter,
  ]);

  // Keyboard arrow / PageUp / PageDown paging and Escape to dismiss page nav overlay
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;

      if (e.key === 'Escape' && pageNavOpen) {
        e.preventDefault();
        setPageNavOpen(false);
        return;
      }

      const scroller = scrollerRef.current;
      if (!scroller || totalSlidesCount <= 1) return;

      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.closest('button, a, input, textarea, select') ||
          target.isContentEditable)
      ) {
        return;
      }

      let direction = 0;
      if (isHorizontal) {
        if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
          direction = 1;
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          direction = -1;
        }
      } else if (
        e.key === 'ArrowDown' ||
        e.key === 'PageDown' ||
        e.key === ' '
      ) {
        direction = 1;
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        direction = -1;
      }
      if (direction === 0) return;

      e.preventDefault();
      const slideSize = getSlideSize(scroller, isHorizontal);
      if (slideSize <= 0) return;

      const currentIndex = Math.round(
        getScrollOffset(scroller, isHorizontal) / slideSize
      );
      const nextIndex = Math.max(
        0,
        Math.min(currentIndex + direction, totalSlidesCount - 1)
      );
      if (nextIndex !== currentIndex) {
        scrollToSlideIndex(nextIndex, 'smooth');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [totalSlidesCount, scrollToSlideIndex, pdfDoc, isHorizontal, pageNavOpen]);

  const handleFilterChange = (nextFilter: FeedFilter) => {
    updateActiveSlideIndex(0);
    setFilter(nextFilter);
    if (scrollerRef.current) {
      scrollToAxisOffset(scrollerRef.current, 0, 'auto', isHorizontal);
    }
  };

  const handleResetProgress = async () => {
    try {
      await resetBookOriginalProgress(book.id);
    } catch {
      return;
    }
    recordBookPosition(book.id, { pageNumber: 1 });
    updateActiveSlideIndex(0);
    if (scrollerRef.current) {
      scrollToAxisOffset(scrollerRef.current, 0, 'smooth', isHorizontal);
    }
  };

  const handleJumpToSlideIndex = useCallback(
    (targetIndex: number, fromIndex: number) => {
      const behavior: ScrollBehavior =
        Math.abs(targetIndex - fromIndex) <= 1 ? 'smooth' : 'auto';
      scrollToSlideIndex(targetIndex, behavior);
    },
    [scrollToSlideIndex]
  );

  const hasOriginalView = Boolean(
    book.originalPageCount && book.originalPageCount > 0
  );
  const canNavigatePages = Boolean(
    !pdfLoading &&
    !pdfError &&
    sourceFile &&
    hasOriginalView &&
    visiblePages.length > 0
  );
  const isPageNavVisible = pageNavOpen && canNavigatePages;

  const activePage =
    canNavigatePages && activeSlideIndex < visiblePages.length
      ? visiblePages[activeSlideIndex]
      : null;
  const activePageId = activePage?.id ?? null;
  const activePageCommentsCount = activePageId
    ? (notesByPageId.get(activePageId) ?? []).length
    : 0;
  const activePageHasQuiz = useHasCachedQuiz(activePageId);

  useEffect(() => {
    if (!onBottomBarActionsChange) return;
    if (!activePage) {
      onBottomBarActionsChange({
        pageId: null,
        bookmarked: false,
        commentsCount: 0,
        hasQuiz: false,
        disabled: true,
        onOpenComments: () => {},
        onToggleBookmark: () => {},
        onOpenQuiz: () => {},
      });
      return;
    }

    onBottomBarActionsChange({
      pageId: activePage.id,
      bookmarked: activePage.bookmarked,
      commentsCount: activePageCommentsCount,
      hasQuiz: activePageHasQuiz,
      disabled: false,
      onOpenComments: () => {
        setHighlightedNoteId(null);
        setCommentingPage(activePage);
      },
      onToggleBookmark: () => {
        void toggleOriginalPageBookmark(activePage.id).catch(() => {});
      },
      onOpenQuiz: () => {
        setQuizPage(activePage);
      },
    });
  }, [
    onBottomBarActionsChange,
    activePage,
    activePageCommentsCount,
    activePageHasQuiz,
  ]);

  useEffect(() => {
    return () => {
      onBottomBarActionsChange?.(null);
    };
  }, [onBottomBarActionsChange]);

  const maxPageIndex = Math.max(0, visiblePages.length - 1);
  const clampedPageIndex = Math.max(
    0,
    Math.min(activeSlideIndex, maxPageIndex)
  );
  const atStart = activeSlideIndex <= 0;
  const atEnd = activeSlideIndex >= maxPageIndex;

  const firstUnreadPage = useMemo(
    () => pages?.find((page) => !page.isRead) ?? null,
    [pages]
  );
  const atFirstUnread =
    !firstUnreadPage || activePage?.id === firstUnreadPage.id;
  const canJumpToFirstUnread = Boolean(
    !pdfLoading && !pdfError && sourceFile && hasOriginalView && !atFirstUnread
  );

  const handleJumpToFirstUnread = () => {
    if (!firstUnreadPage) return;
    const targetVisibleIndex = visiblePages.findIndex(
      (page) => page.id === firstUnreadPage.id
    );
    if (targetVisibleIndex !== -1) {
      handleJumpToSlideIndex(targetVisibleIndex, activeSlideIndex);
      return;
    }
    handleNavigate(firstUnreadPage.pageNumber);
  };

  const invertPages = settings.pdfPageColors === 'inverted';

  const stepButtonClass =
    'flex size-11 items-center justify-center rounded-xl border border-[var(--reader-border)] bg-[var(--reader-surface)] text-[var(--reader-text)] transition hover:border-blue-500 hover:text-blue-600 motion-safe:active:scale-95 disabled:pointer-events-none disabled:opacity-35';
  const pageNavPanelClass =
    'pointer-events-auto min-h-0 rounded-2xl border border-[var(--reader-border)] bg-[var(--reader-surface-muted)] p-1 shadow-xl';

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col transition-colors">
      <main className="relative mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col">
        <header
          data-reader-chrome
          className="reader-header relative z-20 shrink-0 border-b border-[var(--reader-border)] bg-[var(--reader-surface)]"
        >
          <ReadingProgressBar items={pages ?? []} />
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2 sm:px-4">
            <p
              className="text-sm font-semibold text-[var(--reader-text)] tabular-nums"
              aria-label="Bieżąca strona"
            >
              {!pages || pages.length === 0
                ? book.originalPageCount
                  ? `Strona ${Math.min(initialResumePage, book.originalPageCount)} z ${book.originalPageCount}`
                  : 'Wczytywanie...'
                : visiblePages.length > 0
                  ? activeSlideIndex >= visiblePages.length &&
                    showCompletionSlide
                    ? 'Książka ukończona'
                    : `Strona ${visiblePages[Math.min(activeSlideIndex, visiblePages.length - 1)].pageNumber} z ${pages.length}`
                  : 'Brak stron w tym widoku'}
            </p>
            <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                disabled={!canJumpToFirstUnread}
                onClick={handleJumpToFirstUnread}
                aria-label="Idź do pierwszej nieprzeczytanej strony"
                title={
                  firstUnreadPage
                    ? `Idź do pierwszej nieprzeczytanej strony (str. ${firstUnreadPage.pageNumber})`
                    : 'Wszystkie strony przeczytane'
                }
                className="inline-flex size-12 shrink-0 items-center justify-center rounded-full border border-[var(--reader-border)] bg-[var(--reader-surface-muted)] text-[var(--reader-text)] shadow-sm transition hover:bg-[var(--reader-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-40"
              >
                <Circle aria-hidden="true" className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={!canNavigatePages}
                aria-expanded={isPageNavVisible}
                aria-controls={isPageNavVisible ? pageNavId : undefined}
                aria-label="Strony PDF"
                onClick={() => setPageNavOpen((open) => !open)}
                className={`inline-flex size-12 shrink-0 items-center justify-center rounded-full border shadow-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-40 ${
                  isPageNavVisible
                    ? 'border-blue-500 bg-blue-600 text-white hover:bg-blue-700'
                    : 'border-[var(--reader-border)] bg-[var(--reader-surface-muted)] text-[var(--reader-text)] hover:bg-[var(--reader-surface-hover)]'
                }`}
              >
                {isHorizontal ? (
                  <ChevronsLeftRight aria-hidden="true" className="h-4 w-4" />
                ) : (
                  <ChevronsUpDown aria-hidden="true" className="h-4 w-4" />
                )}
              </button>
              <BookNavigation
                placement="inline"
                title={book.title}
                mode="original"
                items={pages ?? []}
                audiobook={
                  <LocalAudiobook
                    key={book.id}
                    ref={playerRef}
                    bookId={book.id}
                    title={book.title}
                    unit="Strona"
                    total={pdfDoc?.numPages ?? 0}
                    getPosition={() => activePage?.pageNumber ?? null}
                    readText={async (position) =>
                      pdfDoc
                        ? (await readPdfNarration(pdfDoc, position)).text
                        : ''
                    }
                    onHighlight={setAudiobookHighlight}
                    onActiveChange={setAudiobookScrubberVisible}
                    onPositionComplete={(position) => {
                      const page = pages?.find(
                        (p) => p.pageNumber === position
                      );
                      if (page && !db.originalPages.get(page.id)?.isRead) {
                        return setOriginalPageReadStatus(page.id, true);
                      }
                    }}
                  />
                }
                notes={notes ?? []}
                onNavigate={handleNavigate}
                onShowBookmarks={() => {
                  const first = pages?.find((page) => page.bookmarked);
                  if (!first) return;
                  handleNavigate(first.pageNumber, undefined, 'bookmarked');
                }}
              />
            </div>
          </div>
        </header>

        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* Content states */}
          {pdfLoading || !pages || (hasOriginalView && pages.length === 0) ? (
            initialPreview ? (
              <div className="min-h-0 flex-1 overflow-hidden border-x border-[var(--reader-border)] bg-[var(--reader-surface)]">
                <article className="relative flex h-full w-full shrink-0 flex-col border-b border-[var(--reader-border)] p-1.5 transition-colors sm:p-2.5">
                  <div
                    data-reader-page
                    className="relative flex min-h-0 flex-1 touch-manipulation items-center justify-center"
                  >
                    <div className="relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-2xl border border-[var(--reader-border)] bg-white shadow-sm">
                      <img
                        src={initialPreview.dataUrl}
                        alt={`Strona ${initialResumePage}`}
                        style={{
                          width: `${initialPreview.width}px`,
                          height: `${initialPreview.height}px`,
                        }}
                        className={`block max-h-full max-w-full object-contain ${invertPages ? 'invert' : ''}`}
                      />
                    </div>
                  </div>
                </article>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-[var(--reader-text-muted)]">
                <Loader2 className="h-6 w-6 text-blue-500 motion-safe:animate-spin" />
                <p className="text-sm">Wczytywanie oryginalnych stron PDF...</p>
              </div>
            )
          ) : pdfError || !sourceFile || !hasOriginalView ? (
            <div className="flex flex-1 items-center justify-center px-3 sm:px-4">
              <div className="w-full rounded-3xl border border-[var(--reader-border)] bg-[var(--reader-surface-muted)] p-8 text-center">
                <FileWarning className="mx-auto mb-3 h-8 w-8 text-amber-500" />
                <h3 className="text-base font-semibold text-[var(--reader-text)]">
                  Brak oryginalnego podglądu PDF
                </h3>
                <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--reader-text-muted)]">
                  {pdfError
                    ? pdfError
                    : 'Ten plik PDF został zaimportowany przed dodaniem widoku stron. Wgraj plik PDF ponownie z biblioteki, aby odblokować oryginalne strony.'}
                </p>
              </div>
            </div>
          ) : visiblePages.length === 0 ? (
            <div className="flex flex-1 items-center justify-center px-3 sm:px-4">
              <div className="w-full rounded-3xl border border-[var(--reader-border)] bg-[var(--reader-surface-muted)] p-8 text-center">
                {filter === 'bookmarked' ? (
                  <>
                    <Bookmark className="mx-auto mb-3 h-8 w-8 text-[var(--reader-text-muted)]" />
                    <h3 className="text-base font-semibold text-[var(--reader-text)]">
                      Brak zapisanych stron
                    </h3>
                    <p className="mt-1 text-sm text-[var(--reader-text-muted)]">
                      Kliknij ikonę zakładki na dolnym pasku, aby wrócić do
                      wybranej strony później.
                    </p>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="mx-auto mb-3 h-8 w-8 text-emerald-500" />
                    <h3 className="text-base font-semibold text-[var(--reader-text)]">
                      Wszystkie strony przeczytane!
                    </h3>
                    <p className="mt-1 text-sm text-[var(--reader-text-muted)]">
                      Odhaczyłeś wszystkie {pages.length} stron z „{book.title}
                      ”.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleFilterChange('all')}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--reader-text)] px-4 py-2 text-xs font-semibold text-[var(--reader-surface)]"
                    >
                      Pokaż wszystkie strony
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            // Suspend native re-snapping while a jump replaces the filtered slide list.
            <div
              ref={scrollerRef}
              data-scroll-direction={scrollDirection}
              className={`min-h-0 flex-1 border-x border-[var(--reader-border)] bg-[var(--reader-surface)] [overflow-anchor:none] ${
                isHorizontal
                  ? 'flex flex-row overflow-x-auto overflow-y-hidden overscroll-x-contain'
                  : 'overflow-x-hidden overflow-y-auto overscroll-y-contain'
              } ${
                pendingNavigation
                  ? 'snap-none'
                  : isHorizontal
                    ? 'snap-x snap-mandatory'
                    : 'snap-y snap-mandatory'
              }`}
            >
              {visiblePages.map((page, idx) => (
                <OriginalPageCard
                  key={page.id}
                  page={page}
                  pdfDoc={pdfDoc}
                  invertPages={invertPages}
                  isHighlighted={highlightedPage === page.pageNumber}
                  onReadAt={(offset) =>
                    playerRef.current?.readAt(page.pageNumber, offset)
                  }
                  audiobookHighlight={
                    audiobookHighlight?.position === page.pageNumber
                      ? audiobookHighlight
                      : null
                  }
                  isActiveSlide={idx === activeSlideIndex}
                  scrollDirection={scrollDirection}
                  initialPreview={
                    page.pageNumber === initialResumePage
                      ? initialPreview
                      : null
                  }
                  registerPageRef={registerPageRef}
                />
              ))}

              {showCompletionSlide && (
                <section className="flex h-full w-full shrink-0 snap-start snap-always flex-col items-center justify-center p-8 text-center">
                  <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-500">
                    <Sparkles className="h-6 w-6" />
                  </div>
                  <h3 className="text-base font-bold text-[var(--reader-text)]">
                    Książka ukończona!
                  </h3>
                  <p className="mt-1 text-sm text-[var(--reader-text-muted)]">
                    Przeczytałeś wszystkie {pages.length} stron z „{book.title}
                    ”.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleResetProgress()}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[var(--reader-border)] px-4 py-2 text-xs font-medium text-[var(--reader-text)] transition hover:bg-[var(--reader-surface-muted)]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Odznacz wszystkie strony
                  </button>
                </section>
              )}
            </div>
          )}

          {/* Floating controls sit outside the snap scroller so they stay in place. */}
          {isPageNavVisible && (
            <div
              id={pageNavId}
              data-reader-chrome
              className="pointer-events-none absolute top-2.5 bottom-16 left-1/2 z-10 grid w-screen -translate-x-1/2 grid-cols-[3.375rem_1fr_3.375rem] grid-rows-[minmax(0,18.375rem)] content-center pr-[max(0.625rem,env(safe-area-inset-right,0px))] pl-[max(0.625rem,env(safe-area-inset-left,0px))]"
            >
              <section
                aria-label="Szybka nawigacja po stronach"
                className={`${pageNavPanelClass} col-start-1 [scrollbar-width:none] overflow-x-hidden overflow-y-auto overscroll-y-contain`}
              >
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    disabled={atStart}
                    onClick={() => handleJumpToSlideIndex(0, activeSlideIndex)}
                    aria-label="Idź do początku"
                    title="Idź do początku"
                    className={stepButtonClass}
                  >
                    {isHorizontal ? (
                      <ArrowLeftToLine aria-hidden="true" className="h-4 w-4" />
                    ) : (
                      <ArrowUpToLine aria-hidden="true" className="h-4 w-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={atStart}
                    onClick={() =>
                      handleJumpToSlideIndex(
                        Math.max(0, clampedPageIndex - 10),
                        activeSlideIndex
                      )
                    }
                    aria-label="Cofnij się o 10 stron"
                    title="Cofnij się o 10 stron"
                    className={stepButtonClass}
                  >
                    <span className="text-xs leading-none font-bold">-10</span>
                  </button>

                  <button
                    type="button"
                    disabled={atStart}
                    onClick={() =>
                      handleJumpToSlideIndex(
                        Math.max(
                          0,
                          Math.min(maxPageIndex, activeSlideIndex - 1)
                        ),
                        activeSlideIndex
                      )
                    }
                    aria-label="Cofnij się o stronę"
                    title="Cofnij się o stronę"
                    className={stepButtonClass}
                  >
                    {isHorizontal ? (
                      <ChevronLeft aria-hidden="true" className="h-4.5 w-4.5" />
                    ) : (
                      <ChevronUp aria-hidden="true" className="h-4.5 w-4.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={atEnd}
                    onClick={() =>
                      handleJumpToSlideIndex(
                        Math.min(maxPageIndex, activeSlideIndex + 1),
                        activeSlideIndex
                      )
                    }
                    aria-label="Idź stronę do przodu"
                    title="Idź stronę do przodu"
                    className={stepButtonClass}
                  >
                    {isHorizontal ? (
                      <ChevronRight
                        aria-hidden="true"
                        className="h-4.5 w-4.5"
                      />
                    ) : (
                      <ChevronDown aria-hidden="true" className="h-4.5 w-4.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={atEnd}
                    onClick={() =>
                      handleJumpToSlideIndex(
                        Math.min(maxPageIndex, activeSlideIndex + 10),
                        activeSlideIndex
                      )
                    }
                    aria-label="Skocz o 10 stron"
                    title="Skocz o 10 stron"
                    className={stepButtonClass}
                  >
                    <span className="text-xs leading-none font-bold">+10</span>
                  </button>

                  <button
                    type="button"
                    disabled={atEnd}
                    onClick={() =>
                      handleJumpToSlideIndex(maxPageIndex, activeSlideIndex)
                    }
                    aria-label="Skocz na koniec"
                    title="Skocz na koniec"
                    className={stepButtonClass}
                  >
                    {isHorizontal ? (
                      <ArrowRightToLine
                        aria-hidden="true"
                        className="h-4 w-4"
                      />
                    ) : (
                      <ArrowDownToLine aria-hidden="true" className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </section>
              <label
                className={`${pageNavPanelClass} col-start-3 flex flex-col items-center`}
              >
                <span className="sr-only">Przewijaj strony PDF</span>
                <span
                  aria-hidden="true"
                  className="px-0.5 py-1 text-xs font-semibold text-[var(--reader-text)] tabular-nums"
                >
                  {visiblePages[clampedPageIndex].pageNumber}
                </span>
                <input
                  type="range"
                  min={1}
                  max={visiblePages.length}
                  value={clampedPageIndex + 1}
                  disabled={visiblePages.length < 2}
                  aria-orientation="vertical"
                  aria-valuetext={`Strona ${visiblePages[clampedPageIndex].pageNumber} z ${pages?.length}`}
                  onChange={(event) => {
                    const index = event.currentTarget.valueAsNumber - 1;
                    sliderTargetRef.current = index;
                    // An earlier page can still be synthesizing when the slider moves again.
                    // Cancel it before its first highlight can pull the reader back.
                    if (scrollToSlideIndex(index, 'instant')) {
                      playerRef.current?.goToPage(
                        visiblePages[index].pageNumber
                      );
                    }
                  }}
                  className="min-h-0 w-full flex-1 cursor-grab touch-none rounded-xl accent-blue-500 [direction:ltr] [writing-mode:vertical-lr] focus-visible:outline-2 focus-visible:outline-blue-500 active:cursor-grabbing disabled:cursor-default disabled:opacity-35"
                />
              </label>
            </div>
          )}
          <div
            data-reader-chrome
            className={`pointer-events-none absolute right-[max(0.625rem,env(safe-area-inset-right,0px))] z-10 ${
              audiobookScrubberVisible ? 'bottom-9' : 'bottom-2.5'
            }`}
          >
            {activePage && (
              <button
                type="button"
                aria-label="Przeczytana strona"
                aria-pressed={activePage.isRead}
                title={
                  activePage.isRead
                    ? 'Odznacz stronę jako nieprzeczytaną'
                    : 'Oznacz stronę jako przeczytaną'
                }
                onClick={() => {
                  void setOriginalPageReadStatus(
                    activePage.id,
                    !activePage.isRead
                  ).catch(() => {});
                }}
                className={`pointer-events-auto flex size-12 items-center justify-center rounded-full text-white shadow-lg transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-text)] motion-safe:active:scale-95 ${
                  activePage.isRead
                    ? 'bg-green-700 hover:bg-green-800'
                    : 'bg-red-700 hover:bg-red-800'
                }`}
              >
                {activePage.isRead ? (
                  <CheckCheck aria-hidden="true" className="size-6" />
                ) : (
                  <Check aria-hidden="true" className="size-6" />
                )}
              </button>
            )}
          </div>
        </div>

        {commentingPage && (
          <PageCommentsModal
            key={commentingPage.id}
            page={commentingPage}
            notes={notesByPageId.get(commentingPage.id) ?? []}
            highlightedNoteId={highlightedNoteId}
            onClose={() => setCommentingPage(null)}
          />
        )}

        {quizPage && pdfDoc && (
          <PageQuizModal
            key={`quiz:${quizPage.id}`}
            targetId={quizPage.id}
            title={`Strona ${quizPage.pageNumber}`}
            unitLabel="strony"
            bookTitle={book.title}
            chapterTitle={quizPage.chapterTitle}
            currentPageNumber={quizPage.pageNumber}
            loadTextContext={() =>
              extractPdfPageTextContext(pdfDoc, quizPage.pageNumber)
            }
            onClose={() => setQuizPage(null)}
          />
        )}
      </main>
    </div>
  );
}
