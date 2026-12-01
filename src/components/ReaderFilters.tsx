'use client';

import { ArrowDownCircle, Bookmark, CheckCircle2, Layers } from 'lucide-react';
import type { FeedFilter } from '../types/book';

interface ReaderFiltersProps {
  itemNounPlural: 'postów' | 'stron';
  filter: FeedFilter;
  onChangeFilter: (next: FeedFilter) => void;
  totalCount: number;
  unreadCount: number;
  bookmarkedCount: number;
  jumpTargetLabel: string | null;
  onJumpToUnread?: () => void;
}

export function ReaderFilters({
  itemNounPlural,
  filter,
  onChangeFilter,
  totalCount,
  unreadCount,
  bookmarkedCount,
  jumpTargetLabel,
  onJumpToUnread,
}: ReaderFiltersProps) {
  const filterOptions: Array<{
    value: FeedFilter;
    label: string;
    count: number;
    icon: typeof Layers;
  }> = [
    {
      value: 'all',
      label: 'Wszystkie',
      count: totalCount,
      icon: Layers,
    },
    {
      value: 'unread',
      label: 'Nieprzeczytane',
      count: unreadCount,
      icon: CheckCircle2,
    },
    {
      value: 'bookmarked',
      label: 'Zapisane',
      count: bookmarkedCount,
      icon: Bookmark,
    },
  ];

  return (
    <section
      aria-label="Filtry i opcje czytania"
      className="rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
            Filtry i opcje
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Filtrowanie {itemNounPlural} i zachowanie podczas czytania
          </p>
        </div>
      </div>

      <div className="space-y-5">
        {/* Filter list */}
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
            Pokaż
          </p>
          <div className="grid grid-cols-1 gap-2">
            {filterOptions.map((opt) => {
              const Icon = opt.icon;
              const active = filter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeFilter(opt.value)}
                  aria-pressed={active}
                  className={`flex items-center justify-between rounded-2xl border px-3.5 py-2.5 text-sm font-medium transition ${
                    active
                      ? 'border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                      : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {opt.label}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      active
                        ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
                    }`}
                  >
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick jump */}
        {jumpTargetLabel && onJumpToUnread && (
          <button
            type="button"
            onClick={onJumpToUnread}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-500 motion-safe:active:scale-[0.99]"
          >
            <ArrowDownCircle className="h-4 w-4" />
            {jumpTargetLabel}
          </button>
        )}
      </div>
    </section>
  );
}
