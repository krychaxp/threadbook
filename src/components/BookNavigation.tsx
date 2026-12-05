'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { Bookmark, Hash, MessageCircle, MoreHorizontal, X } from 'lucide-react';
import type { Note, OriginalPage, Post } from '../types/book';
import { Modal } from './Modal';

interface BookNavigationProps {
  title: string;
  mode: 'original' | 'text';
  items: ReadonlyArray<OriginalPage | Post>;
  notes: readonly Note[];
  onNavigate: (number: number, noteId?: string) => void;
  onShowBookmarks: () => void;
  audiobook?: ReactNode;
  placement?: 'floating' | 'inline';
}

function itemNumber(item: OriginalPage | Post) {
  return 'pageNumber' in item ? item.pageNumber : item.index + 1;
}

export function BookNavigation({
  title,
  mode,
  items,
  notes,
  onNavigate,
  onShowBookmarks,
  placement = 'floating',
  audiobook,
}: BookNavigationProps) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<'page' | 'bookmarks' | 'comments'>(
    'page'
  );
  const [search, setSearch] = useState('');
  const id = useId();
  const isPdf = mode === 'original';
  const unit = isPdf ? 'Strona' : 'Post';
  const itemsById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items]
  );
  const bookmarks = useMemo(
    () => items.filter((item) => item.bookmarked),
    [items]
  );
  const bookNotes = useMemo(
    () => notes.filter((note) => itemsById.has(note.postId)),
    [notes, itemsById]
  );
  const query = search.trim().toLocaleLowerCase('pl');
  const matchingBookmarks = bookmarks.filter((item) =>
    `${itemNumber(item)} ${item.chapterTitle ?? ''} ${'content' in item ? item.content : ''}`
      .toLocaleLowerCase('pl')
      .includes(query)
  );
  const matchingNotes = bookNotes.filter((note) =>
    note.text.toLocaleLowerCase('pl').includes(query)
  );

  const jump = (number: number, noteId?: string) => {
    setOpen(false);
    onNavigate(number, noteId);
  };

  return (
    <>
      <div
        data-reader-chrome
        className={
          placement === 'inline'
            ? 'flex shrink-0 gap-1.5 sm:gap-2'
            : 'pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-20 mx-auto flex max-w-2xl justify-end gap-2 px-3 sm:px-4'
        }
      >
        {audiobook}
        <button
          type="button"
          onClick={() => {
            setSection('page');
            setSearch('');
            setOpen(true);
          }}
          aria-label="Nawigacja po książce"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={id}
          className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-800 shadow-sm hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
        >
          <MoreHorizontal aria-hidden="true" className="h-6 w-6" />
        </button>
      </div>
      <Modal
        id={id}
        open={open}
        onClose={() => setOpen(false)}
        label="Nawigacja po książce"
        labelledBy={`${id}-title`}
      >
        {open && (
          <>
            <div className="mb-5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id={`${id}-title`} className="text-lg font-bold">
                  Nawigacja po książce
                </h2>
                <p className="mt-1 text-sm [overflow-wrap:anywhere] text-zinc-500 dark:text-zinc-400">
                  {title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Zamknij nawigację"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X aria-hidden="true" className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-5 grid grid-cols-3 gap-1 rounded-2xl bg-zinc-100 p-1 dark:bg-zinc-800">
              {(
                [
                  {
                    value: 'page',
                    label: isPdf ? 'Strona' : 'Post',
                    icon: Hash,
                  },
                  {
                    value: 'bookmarks',
                    label: `Zapisane (${bookmarks.length})`,
                    icon: Bookmark,
                  },
                  {
                    value: 'comments',
                    label: `Komentarze (${bookNotes.length})`,
                    icon: MessageCircle,
                  },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={section === option.value}
                  onClick={() => {
                    setSection(option.value);
                    setSearch('');
                  }}
                  className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 ${section === option.value ? 'bg-white font-bold text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-white' : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white'}`}
                >
                  <option.icon aria-hidden="true" className="h-4 w-4" />
                  <span>{option.label}</span>
                </button>
              ))}
            </div>

            {section === 'page' ? (
              <form
                aria-label={isPdf ? 'Przejdź do strony' : 'Przejdź do posta'}
                onSubmit={(event) => {
                  event.preventDefault();
                  const input =
                    event.currentTarget.elements.namedItem('number');
                  if (!(input instanceof HTMLInputElement)) return;
                  const number = input.valueAsNumber;
                  if (items.some((item) => itemNumber(item) === number))
                    jump(number);
                  else {
                    input.setCustomValidity(
                      'To miejsce nie istnieje w tej książce.'
                    );
                    input.reportValidity();
                  }
                }}
              >
                <label
                  htmlFor={`${id}-number`}
                  className="mb-2 block text-sm font-semibold"
                >
                  {isPdf ? 'Numer strony' : 'Numer posta'} (wymagany)
                </label>
                <input
                  id={`${id}-number`}
                  name="number"
                  type="number"
                  inputMode="numeric"
                  enterKeyHint="go"
                  min={1}
                  max={items.length}
                  step={1}
                  required
                  onInput={(event) => event.currentTarget.setCustomValidity('')}
                  aria-describedby={`${id}-range`}
                  className="min-h-12 w-full rounded-xl border border-zinc-500 bg-transparent px-3 py-2 text-base user-invalid:border-red-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                />
                <p
                  id={`${id}-range`}
                  className="mt-2 text-xs text-zinc-500 dark:text-zinc-400"
                >
                  {isPdf
                    ? `Wpisz numer od 1 do ${items.length}. To numer strony w pliku PDF.`
                    : `Wpisz numer od 1 do ${items.length}. EPUB jest podzielony na posty.`}
                </p>
                <button
                  type="submit"
                  className="mt-4 min-h-12 w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-500"
                >
                  {isPdf ? 'Przejdź do strony' : 'Przejdź do posta'}
                </button>
              </form>
            ) : (
              <>
                <search className="mb-4 block">
                  <label
                    htmlFor={`${id}-search`}
                    className="mb-2 block text-sm font-semibold"
                  >
                    {section === 'comments'
                      ? 'Szukaj komentarza'
                      : 'Szukaj zapisanych miejsc'}
                  </label>
                  <input
                    id={`${id}-search`}
                    type="search"
                    name="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    className="min-h-12 w-full rounded-xl border border-zinc-500 bg-transparent px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                  />
                </search>

                {section === 'bookmarks' ? (
                  <>
                    {bookmarks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onShowBookmarks();
                        }}
                        className="mb-4 min-h-12 w-full rounded-xl border border-blue-500 px-4 py-3 text-sm font-semibold text-blue-600 hover:bg-blue-500/10 dark:text-blue-400"
                      >
                        {isPdf
                          ? 'Czytaj tylko zapisane strony'
                          : 'Czytaj tylko zapisane posty'}
                      </button>
                    )}
                    <ul className="space-y-2">
                      {matchingBookmarks.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => jump(itemNumber(item))}
                            className="min-h-12 w-full rounded-2xl border border-zinc-200 p-3 text-left hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
                          >
                            <span className="flex items-center gap-2 text-sm font-semibold">
                              <Bookmark
                                aria-hidden="true"
                                className="h-4 w-4 text-amber-500"
                              />
                              {unit} {itemNumber(item)}
                            </span>
                            {item.chapterTitle && (
                              <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
                                {item.chapterTitle}
                              </span>
                            )}
                            {'content' in item && (
                              <span className="mt-1 line-clamp-2 block text-sm text-zinc-600 dark:text-zinc-300">
                                {item.content}
                              </span>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                    {bookmarks.length === 0 ? (
                      <p className="py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">
                        Nie masz jeszcze zapisanych miejsc w tej książce. Dodaj
                        je ikoną zakładki podczas czytania.
                      </p>
                    ) : (
                      matchingBookmarks.length === 0 && (
                        <p className="py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">
                          Brak wyników dla tego wyszukiwania.
                        </p>
                      )
                    )}
                  </>
                ) : (
                  <>
                    <ul className="space-y-2">
                      {matchingNotes.map((note) => {
                        const item = itemsById.get(note.postId);
                        if (!item) return null;
                        return (
                          <li key={note.id}>
                            <button
                              type="button"
                              onClick={() => jump(itemNumber(item), note.id)}
                              className="min-h-12 w-full rounded-2xl border border-zinc-200 p-3 text-left hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
                            >
                              <span className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
                                <MessageCircle
                                  aria-hidden="true"
                                  className="h-4 w-4"
                                />
                                {unit} {itemNumber(item)}
                                <time
                                  dateTime={new Date(
                                    note.createdAt
                                  ).toISOString()}
                                  className="ml-auto text-zinc-500 dark:text-zinc-400"
                                >
                                  {new Date(note.createdAt).toLocaleDateString(
                                    'pl-PL'
                                  )}
                                </time>
                              </span>
                              <span className="mt-2 block text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">
                                {note.text}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {bookNotes.length === 0 ? (
                      <p className="py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">
                        Nie masz jeszcze komentarzy w tej książce. Dodaj notatkę
                        przy wybranej stronie lub poście.
                      </p>
                    ) : (
                      matchingNotes.length === 0 && (
                        <p className="py-4 text-center text-sm text-zinc-500 dark:text-zinc-400">
                          Brak wyników dla tego wyszukiwania.
                        </p>
                      )
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </Modal>
    </>
  );
}
