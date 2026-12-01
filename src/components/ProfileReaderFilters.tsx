'use client';

import { useSessionQuery } from '../db/sessionStore';
import { db } from '../db/database';
import type {
  Book,
  BookViewMode,
  FeedFilter,
  OriginalPage,
  Post,
} from '../types/book';
import { ReaderFilters } from './ReaderFilters';

interface ProfileReaderFiltersProps {
  book: Book | null;
  view: BookViewMode;
  filter: FeedFilter;
  onChangeFilter: (filter: FeedFilter) => void;
  onResumeReading: () => void;
}

export function ProfileReaderFilters({
  book,
  view,
  filter,
  onChangeFilter,
  onResumeReading,
}: ProfileReaderFiltersProps) {
  const items = useSessionQuery<Array<OriginalPage | Post>>(() => {
    if (!book) return [];
    return view === 'original'
      ? db.originalPages.where('bookId').equals(book.id).sortBy('pageNumber')
      : db.posts.where('bookId').equals(book.id).sortBy('index');
  }, [book?.id, view]);

  if (!book)
    return (
      <section className="rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
        <h2 className="text-base font-bold">Filtry i opcje czytania</h2>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
          Otwórz książkę z biblioteki, aby ustawić filtry postów lub stron.
        </p>
      </section>
    );

  const firstUnread = items?.find((item) => !item.isRead);
  return (
    <div className="space-y-3">
      <ReaderFilters
        itemNounPlural={view === 'original' ? 'stron' : 'postów'}
        filter={filter}
        onChangeFilter={onChangeFilter}
        totalCount={
          items?.length ??
          (view === 'original'
            ? (book.originalPageCount ?? 0)
            : book.totalPosts)
        }
        unreadCount={items?.filter((item) => !item.isRead).length ?? 0}
        bookmarkedCount={items?.filter((item) => item.bookmarked).length ?? 0}
        jumpTargetLabel={
          firstUnread
            ? 'pageNumber' in firstUnread
              ? `Skocz do str. ${firstUnread.pageNumber}`
              : `Skocz do nieprzeczytanego (#${firstUnread.index + 1})`
            : null
        }
        onJumpToUnread={() => {
          if (filter === 'bookmarked') onChangeFilter('all');
          onResumeReading();
        }}
      />
      <button
        type="button"
        onClick={onResumeReading}
        className="min-h-11 w-full rounded-2xl border border-zinc-200 px-4 py-3 text-sm font-semibold hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800"
      >
        Wróć do czytania
      </button>
    </div>
  );
}
