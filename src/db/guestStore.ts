import {
  db,
  batchSessionChanges,
  DEFAULT_READER_SETTINGS,
  getReadingSession,
  assertReadingSession,
  markGuestHydrated,
  type ReadingSession,
} from './sessionStore';
import { assertCanAddBookWithSize } from '../lib/limits';
import { getLocalDateString, isDailyGoalMet } from '../lib/streak';
import type {
  Book,
  Post,
  OriginalPage,
  Note,
  ReaderSettings,
  ReadingActivityDay,
  SourceFileRecord,
} from '../types/book';

export const GUEST_DATABASE_NAME = 'ThreadBookDB';
export const GUEST_DATABASE_VERSION = 6;
export const GUEST_ERROR_EVENT = 'threadbook:guest-error';
const META_STORES = [
  'books',
  'posts',
  'originalPages',
  'notes',
  'settings',
] as const;
const ALL_STORES = [...META_STORES, 'readingDays', 'sourceFiles'];
interface GuestSnapshot {
  books: Book[];
  posts: Post[];
  originalPages: OriginalPage[];
  notes: Note[];
  settings: ReaderSettings[];
  readingDays: ReadingActivityDay[];
}
let queue: Promise<unknown> = Promise.resolve();
let channel: BroadcastChannel | undefined;
export function subscribeGuestChanges(refresh: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const connection = new BroadcastChannel('threadbook:guest-library');
  channel = connection;
  connection.addEventListener('message', refresh);
  return () => {
    if (channel === connection) channel = undefined;
    connection.close();
  };
}
function assertGuest(expected: ReadingSession) {
  assertReadingSession(expected);
  if (expected.userId)
    throw new Error('Biblioteka lokalna jest dostępna w trybie bez logowania.');
}
async function guestTask<T>(
  work: (expected: ReadingSession) => Promise<T>
): Promise<T> {
  const expected = getReadingSession();
  const task = queue
    .catch(() => {})
    .then(async () => {
      assertGuest(expected);
      try {
        return await work(expected);
      } catch (error) {
        if (getReadingSession() === expected && typeof window !== 'undefined') {
          const message =
            error instanceof Error
              ? error.message
              : 'Nie udało się zapisać danych na urządzeniu.';
          window.dispatchEvent(
            new CustomEvent(GUEST_ERROR_EVENT, { detail: message })
          );
        }
        throw error;
      }
    });
  queue = task;
  return task;
}
function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined')
    return Promise.reject(
      new Error(
        'Przeglądarka nie udostępnia lokalnego zapisu. Sprawdź ustawienia prywatności.'
      )
    );
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(GUEST_DATABASE_NAME, GUEST_DATABASE_VERSION);
    request.onupgradeneeded = () => {
      for (const name of ALL_STORES)
        if (!request.result.objectStoreNames.contains(name))
          request.result.createObjectStore(name, {
            keyPath:
              name === 'sourceFiles'
                ? 'bookId'
                : name === 'readingDays'
                  ? 'date'
                  : 'id',
          });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () =>
      reject(new Error('Nie udało się otworzyć lokalnej biblioteki.'));
    request.onblocked = () =>
      reject(new Error('Zamknij inne karty ThreadBook i spróbuj ponownie.'));
  });
}
function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(
        new Error(
          transaction.error?.name === 'QuotaExceededError'
            ? 'Brak miejsca na urządzeniu. Zmiana nie została zapisana.'
            : 'Nie udało się zapisać danych na urządzeniu.'
        )
      );
  });
}
async function readSnapshot(
  transaction: IDBTransaction
): Promise<GuestSnapshot> {
  const [books, posts, originalPages, notes, settings, readingDays] =
    await Promise.all([
      ...META_STORES.map((name) =>
        read(transaction.objectStore(name).getAll())
      ),
      read<ReadingActivityDay[]>(
        transaction.objectStore('readingDays').getAll()
      ),
    ]);
  return {
    books: books as Book[],
    posts: posts as Post[],
    originalPages: originalPages as OriginalPage[],
    notes: notes as Note[],
    settings: settings as ReaderSettings[],
    readingDays: readingDays as ReadingActivityDay[],
  };
}
function applySnapshot(
  state: GuestSnapshot,
  expected: ReadingSession,
  sources?: SourceFileRecord[]
) {
  assertGuest(expected);
  batchSessionChanges(() => {
    db.books.clear();
    db.books.bulkAdd(state.books);
    db.posts.clear();
    db.posts.bulkAdd(state.posts);
    db.originalPages.clear();
    db.originalPages.bulkAdd(state.originalPages);
    db.notes.clear();
    db.notes.bulkAdd(state.notes);
    db.settings.clear();
    db.settings.bulkAdd(state.settings);
    db.readingDays.clear();
    db.readingDays.bulkAdd(state.readingDays);
    const ids = new Set(state.books.map((book) => book.id));
    for (const file of db.sourceFiles.toArray())
      if (!ids.has(file.bookId)) db.sourceFiles.delete(file.bookId);
    for (const file of sources ?? []) {
      const current = db.sourceFiles.get(file.bookId);
      if (!current || current.createdAt !== file.createdAt)
        db.sourceFiles.put(file);
    }
  });
  markGuestHydrated();
}
function persistChanges<T extends { id: string }>(
  store: IDBObjectStore,
  before: T[],
  after: T[]
) {
  const original = new Map(before.map((row) => [row.id, row]));
  for (const row of after) {
    if (original.get(row.id) !== row) store.put(row);
    original.delete(row.id);
  }
  for (const id of original.keys()) store.delete(id);
}
function persistReadingDays(
  store: IDBObjectStore,
  before: ReadingActivityDay[],
  after: ReadingActivityDay[]
) {
  const original = new Map(before.map((row) => [row.date, row]));
  for (const row of after) {
    if (original.get(row.date) !== row) store.put(row);
    original.delete(row.date);
  }
  for (const date of original.keys()) store.delete(date);
}

// The transaction reads persisted rows, so independent edits in two tabs cannot
// overwrite each other's progress. Blobs are written only on import and deletion.
async function writeGuest<T>(
  edit: (state: GuestSnapshot, transaction: IDBTransaction) => T,
  source?: SourceFileRecord
): Promise<T> {
  return guestTask(async (expected) => {
    const connection = await openDatabase();
    try {
      assertGuest(expected);
      const transaction = connection.transaction(ALL_STORES, 'readwrite');
      const done = transactionDone(transaction);
      try {
        const before = await readSnapshot(transaction);
        const after = { ...before };
        assertGuest(expected);
        const result = edit(after, transaction);
        persistChanges(
          transaction.objectStore('books'),
          before.books,
          after.books
        );
        persistChanges(
          transaction.objectStore('posts'),
          before.posts,
          after.posts
        );
        persistChanges(
          transaction.objectStore('originalPages'),
          before.originalPages,
          after.originalPages
        );
        persistChanges(
          transaction.objectStore('notes'),
          before.notes,
          after.notes
        );
        persistChanges(
          transaction.objectStore('settings'),
          before.settings,
          after.settings
        );
        persistReadingDays(
          transaction.objectStore('readingDays'),
          before.readingDays,
          after.readingDays
        );
        if (source) transaction.objectStore('sourceFiles').put(source);
        await done;
        applySnapshot(after, expected, source ? [source] : undefined);
        channel?.postMessage('changed');
        return result;
      } catch (error) {
        try {
          transaction.abort();
        } catch {
          /* It may already have finished. */
        }
        await done.catch(() => {});
        throw error;
      }
    } finally {
      connection.close();
    }
  });
}
export async function restoreGuestLibrary(): Promise<void> {
  await guestTask(async (expected) => {
    const connection = await openDatabase();
    try {
      assertGuest(expected);
      const transaction = connection.transaction(ALL_STORES, 'readonly');
      const done = transactionDone(transaction);
      const [state, sources] = await Promise.all([
        readSnapshot(transaction),
        read<SourceFileRecord[]>(
          transaction.objectStore('sourceFiles').getAll()
        ),
      ]);
      await done;
      applySnapshot(state, expected, sources);
    } finally {
      connection.close();
    }
  });
}
export async function saveGuestBook(
  book: Book,
  posts: Post[],
  originalPages: OriginalPage[],
  source: SourceFileRecord
): Promise<void> {
  await writeGuest((state) => {
    if (state.books.some((value) => value.fileHash === book.fileHash))
      throw new Error('Ta książka jest już w lokalnej bibliotece.');
    assertCanAddBookWithSize(state.books, source.blob.size, book.fileHash);
    state.books = [...state.books, book];
    state.posts = [...state.posts, ...posts];
    state.originalPages = [...state.originalPages, ...originalPages];
  }, source);
}
export async function saveGuestSettings(
  patch: Partial<Omit<ReaderSettings, 'id'>>
): Promise<void> {
  await writeGuest((state) => {
    state.settings = [
      {
        ...DEFAULT_READER_SETTINGS,
        ...state.settings[0],
        ...patch,
        id: 'reader-settings',
      },
    ];
  });
}
export async function deleteGuestBook(bookId: string): Promise<void> {
  await writeGuest((state, transaction) => {
    state.books = state.books.filter((book) => book.id !== bookId);
    state.posts = state.posts.filter((post) => post.bookId !== bookId);
    state.originalPages = state.originalPages.filter(
      (page) => page.bookId !== bookId
    );
    state.notes = state.notes.filter((note) => note.bookId !== bookId);
    state.settings = state.settings.map((settings) =>
      settings.lastOpenedBookId === bookId
        ? { ...settings, lastOpenedBookId: undefined }
        : settings
    );
    transaction.objectStore('sourceFiles').delete(bookId);
  });
}
function recordGuestReadingIncrement(
  readingDays: ReadingActivityDay[],
  kind: 'page' | 'post',
  now: number
): ReadingActivityDay[] {
  const today = getLocalDateString(new Date(now));
  const existing = readingDays.find((day) => day.date === today);
  const pagesRead = (existing?.pagesRead ?? 0) + (kind === 'page' ? 1 : 0);
  const postsRead = (existing?.postsRead ?? 0) + (kind === 'post' ? 1 : 0);
  const next: ReadingActivityDay = {
    date: today,
    pagesRead,
    postsRead,
    goalMet: Boolean(existing?.goalMet) || isDailyGoalMet(pagesRead, postsRead),
  };
  return existing
    ? readingDays.map((day) => (day.date === today ? next : day))
    : [...readingDays, next];
}

export async function mutateGuestBook(
  bookId: string,
  action: string,
  payload: Record<string, unknown> = {}
) {
  return writeGuest((state) => {
    const book = state.books.find((value) => value.id === bookId);
    if (!book) throw new Error('Książka została usunięta. Odśwież bibliotekę.');
    const index = payload.index as number;
    const now = Date.now();
    if (action === 'read' || action === 'bookmark') {
      const targetPost = state.posts.find(
        (post) => post.bookId === bookId && post.index === index
      );
      const isNewlyRead =
        action === 'read' &&
        Boolean(payload.value) &&
        Boolean(targetPost && !targetPost.isRead);
      state.posts = state.posts.map((post) =>
        post.bookId === bookId && post.index === index
          ? {
              ...post,
              ...(action === 'read'
                ? {
                    isRead: Boolean(payload.value),
                    readAt: payload.value ? now : undefined,
                  }
                : { bookmarked: !post.bookmarked }),
            }
          : post
      );
      if (isNewlyRead) {
        state.readingDays = recordGuestReadingIncrement(
          state.readingDays,
          'post',
          now
        );
      }
    } else if (action === 'page_read' || action === 'page_bookmark') {
      const targetPage = state.originalPages.find(
        (page) => page.bookId === bookId && page.pageNumber === index
      );
      const isNewlyRead =
        action === 'page_read' &&
        Boolean(payload.value) &&
        Boolean(targetPage && !targetPage.isRead);
      state.originalPages = state.originalPages.map((page) =>
        page.bookId === bookId && page.pageNumber === index
          ? {
              ...page,
              ...(action === 'page_read'
                ? {
                    isRead: Boolean(payload.value),
                    readAt: payload.value ? now : undefined,
                  }
                : { bookmarked: !page.bookmarked }),
            }
          : page
      );
      if (isNewlyRead) {
        state.readingDays = recordGuestReadingIncrement(
          state.readingDays,
          'page',
          now
        );
      }
    } else if (action === 'reset') {
      state.posts = state.posts.map((post) =>
        post.bookId === bookId
          ? { ...post, isRead: false, readAt: undefined }
          : post
      );
    } else if (action === 'page_reset') {
      state.originalPages = state.originalPages.map((page) =>
        page.bookId === bookId
          ? { ...page, isRead: false, readAt: undefined }
          : page
      );
    } else if (action === 'note_save') {
      const note = payload.note as Note;
      if (
        payload.requireExisting &&
        !state.notes.some(
          (value) => value.id === note.id && value.bookId === bookId
        )
      )
        throw new Error('Notatka została usunięta w innej karcie.');
      if (note.bookId !== bookId || !note.text.trim())
        throw new Error('Nieprawidłowa notatka.');
      state.notes = [
        ...state.notes.filter((value) => value.id !== note.id),
        note,
      ];
    } else if (action === 'note_delete') {
      state.notes = state.notes.filter(
        (note) => note.bookId !== bookId || note.id !== payload.id
      );
    } else if (action !== 'view') {
      throw new Error('Nieobsługiwana operacja lokalnego zapisu.');
    }
    const posts = state.posts.filter((post) => post.bookId === bookId);
    const pages = state.originalPages.filter((page) => page.bookId === bookId);
    state.books = state.books.map((value) =>
      value.id === bookId
        ? {
            ...value,
            readCount: posts.filter((post) => post.isRead).length,
            bookmarkedCount: posts.filter((post) => post.bookmarked).length,
            originalReadCount: pages.filter((page) => page.isRead).length,
            originalBookmarkedCount: pages.filter((page) => page.bookmarked)
              .length,
            lastReadAt: now,
            ...(action === 'view'
              ? { preferredView: payload.value as Book['preferredView'] }
              : {}),
          }
        : value
    );
    return {
      bookmarked_indices: posts
        .filter((post) => post.bookmarked)
        .map((post) => post.index),
      original_bookmarked_pages: pages
        .filter((page) => page.bookmarked)
        .map((page) => page.pageNumber),
    };
  });
}
