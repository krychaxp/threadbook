'use client';

import { useRouter } from 'next/navigation';
import { GITHUB_BUG_REPORT_URL } from '../lib/links';
import { useAuth } from './AuthProvider';
import { useThreadBook } from './ThreadBookProvider';
import { FeedView } from './FeedView';
import { LibraryView } from './LibraryView';
import { OriginalPagesView } from './OriginalPagesView';

export function ReaderView() {
  const router = useRouter();
  const {
    books,
    streak,
    cloudSyncStatus,
    triggerCloudSync,
    settings,
    activeBook,
    activeView,
    filter,
    hasBootstrappedCache,
    changeFilter,
    openAddBook,
    openBook,
    notify,
    setPdfBarActions,
  } = useThreadBook();

  const auth = useAuth();
  const hasReadyState =
    hasBootstrappedCache ||
    Boolean(activeBook) ||
    Boolean(books && books.length > 0);

  if (
    !hasReadyState &&
    (auth.loading || (auth.user && cloudSyncStatus.state === 'idle'))
  ) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-12" aria-live="polite">
        {auth.user
          ? 'Wczytywanie biblioteki konta...'
          : 'Wczytywanie lokalnej biblioteki...'}
      </main>
    );
  }
  if (activeBook?.loadError) {
    return (
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-12">
        <h1 className="text-xl font-bold">{activeBook.title}</h1>
        <p role="alert">{activeBook.loadError}</p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void triggerCloudSync()}
            className="rounded-full border px-4 py-3"
          >
            Spróbuj ponownie
          </button>
          <a
            href={GITHUB_BUG_REPORT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-zinc-500 underline underline-offset-2 transition hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            Zgłoś błąd
          </a>
        </div>
      </main>
    );
  }
  if (!activeBook) {
    return (
      <>
        {cloudSyncStatus.state === 'error' && (
          <div
            role="alert"
            className="mx-auto max-w-2xl px-4 pt-4 text-sm text-red-600"
          >
            {cloudSyncStatus.error}{' '}
            <button
              type="button"
              onClick={() => void triggerCloudSync()}
              className="underline"
            >
              Spróbuj ponownie
            </button>
          </div>
        )}
        <LibraryView
          books={books ?? []}
          streak={streak}
          onAddBook={openAddBook}
          onOpenBook={openBook}
          onOpenReminders={() => router.push('/profile')}
          onNotify={notify}
        />
        {cloudSyncStatus.state === 'syncing' && (
          <p
            className="pointer-events-none fixed inset-x-4 bottom-[calc(var(--bottom-nav-height)+0.75rem)] z-40 mx-auto w-fit rounded-full border border-zinc-200 bg-white/95 px-4 py-2 text-xs text-zinc-500 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-400"
            aria-live="polite"
          >
            Wczytywanie danych z konta...
          </p>
        )}
      </>
    );
  }

  if (activeView === 'original') {
    return (
      <OriginalPagesView
        key={`${activeBook.id}:original`}
        book={activeBook}
        settings={settings}
        filter={filter}
        onChangeFilter={changeFilter}
        onBottomBarActionsChange={setPdfBarActions}
      />
    );
  }

  return (
    <FeedView
      key={`${activeBook.id}:text`}
      book={activeBook}
      settings={settings}
      filter={filter}
      onChangeFilter={changeFilter}
    />
  );
}
