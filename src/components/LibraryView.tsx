'use client';

import { useState } from 'react';
import { Bookmark, BookOpen, Plus, Trash2 } from 'lucide-react';
import type { Book, StreakSummary } from '../types/book';
import { deleteBookCompletely } from '../db/database';
import { GITHUB_REPO_URL } from '../lib/links';
import { GitHubIcon } from './GitHubIcon';
import { StreakCard } from './StreakCard';

interface LibraryViewProps {
  books: Book[];
  streak?: StreakSummary;
  onOpenBook: (bookId: string) => void;
  onAddBook: () => void;
  onOpenReminders?: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export function LibraryView({
  books,
  streak,
  onOpenBook,
  onAddBook,
  onOpenReminders,
  onNotify,
}: LibraryViewProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const handleDeleteBook = async (book: Book) => {
    try {
      await deleteBookCompletely(book.id);
    } catch {
      return;
    }
    setConfirmDeleteId(null);
    onNotify('info', `Usunięto „${book.title}” z biblioteki.`);
  };

  return (
    <main className="mx-auto w-full max-w-2xl px-3 py-6 sm:px-4 sm:py-8">
      <div className="mb-7 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
            <BookOpen className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight">ThreadBook</h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Książki jako feed postów
            </p>
          </div>
        </div>
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Repozytorium na GitHubie"
          title="Kod źródłowy na GitHubie"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-600 transition hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <GitHubIcon className="h-5 w-5" />
        </a>
      </div>
      {streak && (books.length > 0 || streak.totalActiveDays > 0) && (
        <StreakCard
          streak={streak}
          variant="compact"
          onOpenReminders={onOpenReminders}
        />
      )}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
          Twoja biblioteka ({books.length})
        </h2>
        <button
          type="button"
          onClick={onAddBook}
          aria-haspopup="dialog"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-zinc-800 motion-safe:active:scale-95 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
        >
          <Plus aria-hidden="true" className="h-4 w-4" strokeWidth={2.5} />
          Dodaj książkę
        </button>
      </div>
      {/* Books List or Empty State */}
      {books.length === 0 ? (
        <div className="mt-4 rounded-3xl border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-zinc-900/50">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
            <BookOpen className="h-6 w-6" />
          </div>
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Biblioteka jest pusta
          </h3>
          <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
            Dodaj swój pierwszy plik EPUB lub PDF, aby zamienić go w przejrzysty
            wątek krótkich postów do skupionego czytania na telefonie i
            desktopie.
          </p>
          <button
            type="button"
            onClick={onAddBook}
            className="mt-5 rounded-full bg-zinc-900 px-5 py-3 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
          >
            Dodaj pierwszą książkę
          </button>
        </div>
      ) : (
        <ul className="mt-3 space-y-3">
          {books.map((book) => {
            const useOriginalStats =
              (book.format === 'pdf' ||
                book.preferredView === 'original' ||
                book.totalPosts === 0) &&
              Boolean(book.originalPageCount && book.originalPageCount > 0);
            const totalItems = useOriginalStats
              ? (book.originalPageCount ?? 0)
              : book.totalPosts;
            const readItems = useOriginalStats
              ? (book.originalReadCount ?? 0)
              : book.readCount;
            const bookmarkedItems = useOriginalStats
              ? (book.originalBookmarkedCount ?? 0)
              : book.bookmarkedCount;
            const pct =
              totalItems > 0 ? Math.round((readItems / totalItems) * 100) : 0;
            const isConfirming = confirmDeleteId === book.id;

            return (
              <li
                key={book.id}
                className="group rounded-3xl border border-zinc-200 bg-white p-4 transition hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/70 dark:hover:border-zinc-700"
              >
                <div className="flex items-start gap-3.5">
                  <button
                    type="button"
                    onClick={() => onOpenBook(book.id)}
                    className="flex min-w-0 flex-1 items-start gap-3.5 text-left"
                  >
                    <div
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-lg font-bold text-white shadow-sm"
                      style={{ backgroundColor: book.coverColor }}
                    >
                      {book.title.slice(0, 1).toUpperCase()}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex shrink-0 rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-zinc-600 uppercase dark:bg-zinc-800 dark:text-zinc-300">
                          {book.format}
                        </span>
                        {typeof book.fileSize === 'number' &&
                          book.fileSize > 0 && (
                            <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
                              {(book.fileSize / (1024 * 1024)).toFixed(1)} MB
                            </span>
                          )}
                        {bookmarkedItems > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                            <Bookmark className="h-3 w-3 fill-current" />
                            {bookmarkedItems}
                          </span>
                        )}
                      </div>

                      <h3 className="mt-1 truncate text-base font-semibold text-zinc-900 group-hover:text-blue-600 dark:text-zinc-100 dark:group-hover:text-blue-400">
                        {book.title}
                      </h3>
                      <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                        {book.author}
                      </p>

                      {book.loadError && (
                        <p className="mt-2 text-xs text-red-600">
                          {book.loadError}
                        </p>
                      )}
                      {/* Progress Bar */}
                      <div className="mt-3">
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="font-medium text-zinc-700 dark:text-zinc-300">
                            {readItems} / {totalItems}{' '}
                            {useOriginalStats ? 'stron' : 'postów'}
                          </span>
                          <span className="font-semibold text-zinc-500 dark:text-zinc-400">
                            {pct}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                          <div
                            className="h-full rounded-full bg-blue-500 duration-300 motion-safe:transition-[width]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </button>

                  {/* Delete Action */}
                  <div className="shrink-0">
                    {isConfirming ? (
                      <div className="flex flex-col gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDeleteBook(book)}
                          className="rounded-xl bg-red-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-red-500"
                        >
                          Usuń
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-xl border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                          Anuluj
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(book.id)}
                        aria-label={`Usuń ${book.title}`}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition hover:bg-red-500/10 hover:text-red-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
