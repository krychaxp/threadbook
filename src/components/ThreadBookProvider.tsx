'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import {
  batchSessionChanges,
  getAccountSession,
  isGuestHydrated,
  setAccountSession,
  useSessionQuery,
} from '../db/sessionStore';
import {
  restoreGuestLibrary,
  subscribeGuestChanges,
  GUEST_ERROR_EVENT,
} from '../db/guestStore';
import {
  hasCloudSynced,
  markPendingLastOpenedBookId,
  readResumeMeta,
  restoreAccountCache,
  syncResumeMetaSnapshot,
} from '../db/resumeCache';
import {
  db,
  DEFAULT_READER_SETTINGS,
  getReaderSettings,
  updateReaderSettings,
} from '../db/database';
import {
  syncWithCloud,
  useCloudSyncStatus,
  CLOUD_ERROR_EVENT,
  type CloudSyncStatus,
} from '../lib/cloudSync';
import { calculateStorageQuota, type StorageQuotaStats } from '../lib/limits';
import {
  calculateStreakSummary,
  formatStreakDaysLabel,
  getLocalDateString,
} from '../lib/streak';
import { useReaderFocus } from '../lib/useReaderFocus';
import { usePwaInstall } from '../lib/usePwaInstall';
import type {
  Book,
  BookViewMode,
  FeedFilter,
  ReaderSettings,
  StreakSummary,
} from '../types/book';
import { BottomNav, type PdfBottomBarActions } from './BottomNav';
import { AuthProvider, useAuth } from './AuthProvider';
import { Toast, type ToastMessage } from './Toast';

const AddBookModal = dynamic(
  () => import('./AddBookModal').then((m) => m.AddBookModal),
  { ssr: false }
);
const InstallAppModal = dynamic(
  () => import('./InstallAppModal').then((m) => m.InstallAppModal),
  { ssr: false }
);

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface ThreadBookContextValue {
  books: Book[] | undefined;
  settings: ReaderSettings;
  activeBook: Book | null;
  activeView: BookViewMode;
  filter: FeedFilter;
  isOffline: boolean;
  hasBootstrappedCache: boolean;
  quota: StorageQuotaStats;
  streak: StreakSummary;
  cloudSyncStatus: CloudSyncStatus;
  triggerCloudSync: () => Promise<void>;
  notify: (kind: ToastMessage['kind'], text: string) => void;
  openAddBook: () => void;
  openBook: (bookId: string) => void;
  updateSettings: (patch: Partial<Omit<ReaderSettings, 'id'>>) => void;
  changeFilter: (next: FeedFilter) => void;
  setPdfBarActions: (actions: PdfBottomBarActions | null) => void;
}

const ThreadBookContext = createContext<ThreadBookContextValue | null>(null);

const LOCATION_EVENT = 'threadbook:location';

export function useThreadBook() {
  const ctx = useContext(ThreadBookContext);
  if (!ctx) {
    throw new Error('useThreadBook must be used within ThreadBookProvider');
  }
  return ctx;
}

function readBookIdFromLocation(): string | null | undefined {
  if (typeof window === 'undefined') return undefined;
  if (/^\/profile\/?$/.test(window.location.pathname)) {
    const stateBookId: unknown = window.history.state?.profileBookId;
    if (stateBookId === null || typeof stateBookId === 'string') {
      return stateBookId;
    }
    return undefined;
  }
  const hash = window.location.hash;
  if (hash === '#library') return null;
  if (hash.startsWith('#book=')) {
    const id = decodeURIComponent(hash.slice('#book='.length)).trim();
    return id || null;
  }
  return undefined;
}

function subscribeLocation(callback: () => void) {
  window.addEventListener('hashchange', callback);
  window.addEventListener('popstate', callback);
  window.addEventListener(LOCATION_EVENT, callback);
  return () => {
    window.removeEventListener('hashchange', callback);
    window.removeEventListener('popstate', callback);
    window.removeEventListener(LOCATION_EVENT, callback);
  };
}

function getServerLocationSnapshot(): string | null | undefined {
  return undefined;
}

function subscribeOnlineStatus(callback: () => void) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function getOfflineSnapshot(): boolean {
  return !navigator.onLine;
}

function getOfflineServerSnapshot(): boolean {
  return false;
}

function ThreadBookInner({
  children,
  toast,
  onDismissToast,
  notify,
}: {
  children: ReactNode;
  toast: ToastMessage | null;
  onDismissToast: () => void;
  notify: (kind: ToastMessage['kind'], text: string) => void;
}) {
  const pathname = usePathname() ?? '/';
  const router = useRouter();
  const isProfile = /^\/profile\/?$/.test(pathname);
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;

  const hashBookId = useSyncExternalStore(
    subscribeLocation,
    readBookIdFromLocation,
    getServerLocationSnapshot
  );
  const isOffline = useSyncExternalStore(
    subscribeOnlineStatus,
    getOfflineSnapshot,
    getOfflineServerSnapshot
  );

  const [addBookOpen, setAddBookOpen] = useState(false);
  const [hasOpenedAddBook, setHasOpenedAddBook] = useState(false);
  const [pdfBarActions, setPdfBarActions] =
    useState<PdfBottomBarActions | null>(null);
  const [hasBootstrappedCache, setHasBootstrappedCache] = useState(false);
  const bootstrappedRef = useRef(false);
  const [readerOptions, setReaderOptions] = useState<{
    bookId: string | null;
    filter: FeedFilter;
  }>({ bookId: null, filter: 'all' });

  const cloudSyncStatus = useCloudSyncStatus();

  useIsomorphicLayoutEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;

    const meta = readResumeMeta();
    if (meta) {
      if (meta.ownerMode === 'account' && meta.ownerId) {
        setAccountSession(meta.ownerId);
      }
      if (db.books.toArray().length === 0 && meta.books.length > 0) {
        batchSessionChanges(() => {
          db.books.bulkAdd(meta.books);
          db.settings.put(meta.settings);
        });
      } else if (!db.settings.get('reader-settings')) {
        db.settings.put(meta.settings);
      }
      setHasBootstrappedCache(true);
      if (meta.ownerMode === 'account' && meta.ownerId) {
        void restoreAccountCache(meta.ownerId).catch(() => {});
      } else {
        void restoreGuestLibrary().catch(() => {});
      }
    } else if (getAccountSession() === null && !isGuestHydrated()) {
      void restoreGuestLibrary().catch(() => {});
    }
  }, []);

  const books = useSessionQuery(
    () => db.books.toArray().sort((a, b) => b.lastReadAt - a.lastReadAt),
    []
  );

  const quota = useMemo(() => calculateStorageQuota(books ?? []), [books]);

  const storedSettings = useSessionQuery(() => getReaderSettings(), []);
  const settings: ReaderSettings = storedSettings ?? DEFAULT_READER_SETTINGS;

  const readingDays = useSessionQuery(() => db.readingDays.toArray(), []);
  const [todayDate, setTodayDate] = useState<string>(() =>
    getLocalDateString()
  );

  useEffect(() => {
    const refreshToday = () => {
      const next = getLocalDateString();
      setTodayDate((curr) => (curr === next ? curr : next));
    };
    window.addEventListener('focus', refreshToday);
    const timer = window.setInterval(refreshToday, 60_000);
    return () => {
      window.removeEventListener('focus', refreshToday);
      window.clearInterval(timer);
    };
  }, []);

  const streak = useMemo(
    () => calculateStreakSummary(readingDays, todayDate),
    [readingDays, todayDate]
  );

  const prevGoalRef = useRef<{
    ownerKey: string;
    date: string;
    goalMet: boolean;
    ready: boolean;
  } | null>(null);

  useEffect(() => {
    const ownerKey = userId ?? 'guest';
    const isSessionReady = userId
      ? Boolean(cloudSyncStatus.lastSyncedAt)
      : isGuestHydrated();
    const prev = prevGoalRef.current;

    if (
      prev &&
      prev.ready &&
      isSessionReady &&
      prev.ownerKey === ownerKey &&
      prev.date === todayDate &&
      !prev.goalMet &&
      streak.todayGoalMet
    ) {
      const label = formatStreakDaysLabel(streak.currentStreak);
      notify(
        'success',
        streak.currentStreak <= 1
          ? 'Cel na dziś zaliczony! Rozpoczynasz nową serię czytania (1 dzień).'
          : `Cel na dziś zaliczony! Seria: ${label} z rzędu.`
      );
    }

    prevGoalRef.current = {
      ownerKey,
      date: todayDate,
      goalMet: streak.todayGoalMet,
      ready: isSessionReady,
    };
  }, [
    userId,
    cloudSyncStatus.lastSyncedAt,
    todayDate,
    streak.todayGoalMet,
    streak.currentStreak,
    notify,
  ]);

  useEffect(() => {
    if (!bootstrappedRef.current || !books) return;
    const sessionOwner = getAccountSession()?.userId ?? null;
    if (
      authLoading &&
      sessionOwner === null &&
      readResumeMeta()?.ownerMode === 'account'
    ) {
      return;
    }
    if (sessionOwner) {
      if (books.length > 0 || hasCloudSynced(sessionOwner)) {
        syncResumeMetaSnapshot(sessionOwner, books, settings);
      }
    } else if (isGuestHydrated()) {
      syncResumeMetaSnapshot(null, books, settings);
    }
  }, [books, settings, authLoading, userId]);

  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#09090b' : '#fafafa');
    }
  }, [settings.theme]);

  const triggerCloudSync = useCallback(async () => {
    if (!userId || isOffline) return;
    await syncWithCloud().catch(() => {}); // Status and toast are published centrally.
  }, [userId, isOffline]);

  useEffect(() => {
    if (!userId) return;
    const refresh = () => {
      if (navigator.onLine) void triggerCloudSync();
    };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      window.clearInterval(timer);
    };
  }, [userId, triggerCloudSync]);

  useEffect(() => {
    if (userId || authLoading) return;
    const refresh = () => {
      void restoreGuestLibrary().catch(() => {});
    };
    const unsubscribe = subscribeGuestChanges(refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      unsubscribe();
    };
  }, [userId, authLoading]);

  useEffect(() => {
    const handleError = (event: Event) =>
      notify('error', (event as CustomEvent<string>).detail);
    window.addEventListener(CLOUD_ERROR_EVENT, handleError);
    window.addEventListener(GUEST_ERROR_EVENT, handleError);
    return () => {
      window.removeEventListener(CLOUD_ERROR_EVENT, handleError);
      window.removeEventListener(GUEST_ERROR_EVENT, handleError);
    };
  }, [notify]);

  const openBook = useCallback(
    (bookId: string) => {
      const targetUrl = `/#book=${encodeURIComponent(bookId)}`;
      setAddBookOpen(false);
      if (isProfile) {
        router.push(targetUrl);
      } else if (
        `${window.location.pathname}${window.location.hash}` !== targetUrl
      ) {
        window.history.pushState(null, '', targetUrl);
        window.dispatchEvent(new Event(LOCATION_EVENT));
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
      const nextSettings: ReaderSettings = {
        ...getReaderSettings(),
        lastOpenedBookId: bookId,
        id: 'reader-settings',
      };
      markPendingLastOpenedBookId(bookId);
      db.settings.put(nextSettings);
      syncResumeMetaSnapshot(
        getAccountSession()?.userId ?? null,
        db.books.toArray(),
        nextSettings
      );
      if (!getAccountSession() || !isOffline) {
        void updateReaderSettings({ lastOpenedBookId: bookId }).catch(() => {});
      }
    },
    [isProfile, isOffline, router]
  );

  const handleBackToLibrary = useCallback(() => {
    const targetUrl = '/#library';
    setAddBookOpen(false);
    if (isProfile) {
      router.push(targetUrl);
    } else if (
      `${window.location.pathname}${window.location.hash}` !== targetUrl
    ) {
      window.history.pushState(null, '', targetUrl);
      window.dispatchEvent(new Event(LOCATION_EVENT));
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    const nextSettings: ReaderSettings = {
      ...getReaderSettings(),
      lastOpenedBookId: undefined,
      id: 'reader-settings',
    };
    markPendingLastOpenedBookId(undefined);
    db.settings.put(nextSettings);
    syncResumeMetaSnapshot(
      getAccountSession()?.userId ?? null,
      db.books.toArray(),
      nextSettings
    );
    if (!getAccountSession() || !isOffline)
      void updateReaderSettings({ lastOpenedBookId: undefined }).catch(
        () => {}
      );
  }, [isProfile, router, isOffline]);

  const handleOpenProfile = useCallback(() => {
    setAddBookOpen(false);
    if (
      typeof hashBookId === 'string' &&
      storedSettings?.lastOpenedBookId !== hashBookId
    ) {
      const nextSettings: ReaderSettings = {
        ...getReaderSettings(),
        lastOpenedBookId: hashBookId,
        id: 'reader-settings',
      };
      markPendingLastOpenedBookId(hashBookId);
      db.settings.put(nextSettings);
      syncResumeMetaSnapshot(
        getAccountSession()?.userId ?? null,
        db.books.toArray(),
        nextSettings
      );
      if (!getAccountSession() || !isOffline) {
        void updateReaderSettings({ lastOpenedBookId: hashBookId }).catch(
          () => {}
        );
      }
    }
    if (!isProfile) {
      router.push('/profile');
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [
    hashBookId,
    isProfile,
    isOffline,
    router,
    storedSettings?.lastOpenedBookId,
  ]);

  const updateSettings = useCallback(
    (patch: Partial<Omit<ReaderSettings, 'id'>>) => {
      void updateReaderSettings(patch).catch(() => {});
    },
    []
  );

  const activeBook = useMemo(() => {
    if (!books) return null;
    const candidateId =
      hashBookId !== undefined ? hashBookId : storedSettings?.lastOpenedBookId;
    if (!candidateId) return null;
    return books.find((b) => b.id === candidateId) ?? null;
  }, [books, hashBookId, storedSettings?.lastOpenedBookId]);

  const activeView: BookViewMode = useMemo(() => {
    if (!activeBook) return 'text';
    if (
      activeBook.format === 'pdf' &&
      Boolean(activeBook.originalPageCount && activeBook.originalPageCount > 0)
    ) {
      return 'original';
    }
    if (
      activeBook.preferredView === 'original' &&
      Boolean(activeBook.originalPageCount && activeBook.originalPageCount > 0)
    ) {
      return 'original';
    }
    return 'text';
  }, [activeBook]);

  const readerRootRef = useReaderFocus(
    activeBook && !isProfile && !addBookOpen
      ? `${activeBook.id}:${activeView}`
      : null
  );

  useEffect(() => {
    document.title = isProfile
      ? 'Profil — ThreadBook'
      : activeBook
        ? `${activeBook.title} — ThreadBook`
        : 'ThreadBook — Czytnik ebooków PDF i EPUB w formie feedu';
  }, [activeBook, isProfile]);

  useEffect(() => {
    if (isProfile) {
      document
        .querySelector<HTMLHeadingElement>('main h1')
        ?.focus({ preventScroll: true });
    }
  }, [isProfile]);

  const filter =
    readerOptions.bookId === activeBook?.id ? readerOptions.filter : 'all';
  const changeFilter = useCallback(
    (next: FeedFilter) => {
      setReaderOptions({
        bookId: activeBook?.id ?? null,
        filter: next,
      });
    },
    [activeBook?.id]
  );

  const hasActiveFilters = filter !== 'all';

  const isOriginalMode = Boolean(
    !isProfile && activeBook && activeView === 'original'
  );

  const openAddBook = useCallback(() => {
    if (authLoading) {
      notify('info', 'Poczekaj na wczytanie biblioteki.');
      return;
    }
    if (userId && isOffline) {
      notify('error', 'Dodawanie książek do konta wymaga internetu.');
      return;
    }
    if (userId && !cloudSyncStatus.lastSyncedAt) {
      notify('info', 'Poczekaj na wczytanie biblioteki konta.');
      return;
    }
    setHasOpenedAddBook(true);
    setAddBookOpen(true);
  }, [userId, authLoading, isOffline, cloudSyncStatus.lastSyncedAt, notify]);

  const contextValue = useMemo<ThreadBookContextValue>(
    () => ({
      books,
      settings,
      activeBook,
      activeView,
      filter,
      isOffline,
      hasBootstrappedCache,
      quota,
      streak,
      cloudSyncStatus,
      triggerCloudSync,
      notify,
      openAddBook,
      openBook,
      updateSettings,
      changeFilter,
      setPdfBarActions,
    }),
    [
      books,
      settings,
      activeBook,
      activeView,
      filter,
      isOffline,
      hasBootstrappedCache,
      quota,
      streak,
      cloudSyncStatus,
      triggerCloudSync,
      notify,
      openAddBook,
      openBook,
      updateSettings,
      changeFilter,
      setPdfBarActions,
    ]
  );

  const {
    canInstall: canInstallApp,
    installMode,
    installing: isInstallingApp,
    iosGuideOpen,
    triggerInstall,
    closeIosGuide,
  } = usePwaInstall({ onNotify: notify });

  return (
    <ThreadBookContext.Provider value={contextValue}>
      <div
        ref={readerRootRef}
        className={`bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100 ${
          isOriginalMode
            ? 'flex h-dvh flex-col overflow-hidden pt-[env(safe-area-inset-top,0px)] pb-[var(--bottom-nav-height)]'
            : 'min-h-dvh pt-[env(safe-area-inset-top,0px)] pb-[var(--bottom-nav-height)]'
        }`}
      >
        {children}

        <BottomNav
          isLibrary={!isProfile && !activeBook}
          isProfile={isProfile}
          isPdfReader={isOriginalMode}
          addBookOpen={addBookOpen}
          hasActiveFilters={hasActiveFilters}
          pdfActions={isOriginalMode ? pdfBarActions : null}
          canInstallApp={canInstallApp}
          isInstallingApp={isInstallingApp}
          installUsesDialog={installMode === 'ios'}
          onHome={handleBackToLibrary}
          onOpenProfile={handleOpenProfile}
          onInstallApp={() => {
            void triggerInstall();
          }}
        />

        {hasOpenedAddBook && !authLoading && (
          <AddBookModal
            key={userId ?? 'guest'}
            open={addBookOpen}
            quota={quota}
            onClose={() => setAddBookOpen(false)}
            onOpenBook={openBook}
            onNotify={notify}
          />
        )}

        {iosGuideOpen && <InstallAppModal open onClose={closeIosGuide} />}

        <Toast toast={toast} onDismiss={onDismissToast} />
      </div>
    </ThreadBookContext.Provider>
  );
}

export function ThreadBookProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const notify = useCallback((kind: ToastMessage['kind'], text: string) => {
    const id = crypto.randomUUID();
    setToast({ id, kind, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 4500);
  }, []);

  return (
    <AuthProvider onNotify={notify}>
      <ThreadBookInner
        toast={toast}
        onDismissToast={() => setToast(null)}
        notify={notify}
      >
        {children}
      </ThreadBookInner>
    </AuthProvider>
  );
}
