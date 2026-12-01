import { Blob as NodeBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  db,
  setAccountSession,
  DEFAULT_READER_SETTINGS,
} from '../db/sessionStore';
import {
  restoreGuestLibrary,
  saveGuestBook,
  saveGuestSettings,
  mutateGuestBook,
  deleteGuestBook,
  GUEST_DATABASE_NAME,
  GUEST_DATABASE_VERSION,
} from '../db/guestStore';
import {
  setPostReadStatus,
  setOriginalPageReadStatus,
  togglePostBookmark,
  addPostNote,
  updatePostNote,
  deletePostNote,
  updateReaderSettings,
} from '../db/database';
import type { Book, Post, OriginalPage, SourceFileRecord } from '../types/book';

const cloud = vi.hoisted(() => ({
  mutateCloudBook: vi.fn(),
  saveCloudSettings: vi.fn(),
  deleteCloudBook: vi.fn(),
}));
vi.mock('../lib/cloudSync', () => cloud);
const book: Book = {
  id: 'guest-book',
  title: 'Local book',
  author: 'Test',
  format: 'pdf',
  fileHash: 'guest-hash',
  fileSize: 5,
  totalPosts: 2,
  readCount: 0,
  bookmarkedCount: 0,
  originalPageCount: 2,
  originalReadCount: 0,
  originalBookmarkedCount: 0,
  preferredView: 'original',
  coverColor: '#000000',
  createdAt: 1,
  lastReadAt: 1,
};
const posts: Post[] = [0, 1].map((index) => ({
  id: `${book.id}:${index}`,
  bookId: book.id,
  index,
  content: `Text ${index}`,
  chapterTitle: 'Chapter',
  chapterIndex: 0,
  isRead: false,
  bookmarked: false,
}));
const pages: OriginalPage[] = [1, 2].map((pageNumber) => ({
  id: `${book.id}:page:${pageNumber}`,
  bookId: book.id,
  pageNumber,
  isRead: false,
  bookmarked: false,
}));
function source(): SourceFileRecord {
  return {
    bookId: book.id,
    // Node's cloneable Blob has different BYOB stream typings from the DOM Blob.
    blob: new NodeBlob(['hello'], {
      type: 'application/pdf',
    }) as unknown as Blob,
    mimeType: 'application/pdf',
    createdAt: 1,
  };
}
function clearMemory() {
  setAccountSession('another-account');
  setAccountSession(null);
}
async function persistedSources() {
  return new Promise<SourceFileRecord[]>((resolve, reject) => {
    const request = indexedDB.open(GUEST_DATABASE_NAME, GUEST_DATABASE_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const connection = request.result;
      const transaction = connection.transaction('sourceFiles', 'readonly');
      const files = transaction.objectStore('sourceFiles').getAll();
      transaction.oncomplete = () => {
        connection.close();
        resolve(files.result);
      };
    };
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('indexedDB', new IDBFactory());
  clearMemory();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
});
afterEach(() => {
  clearMemory();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('guest persistence', () => {
  it('restores books, source files and settings from IndexedDB after RAM is cleared', async () => {
    await saveGuestBook(book, posts, pages, source());
    await saveGuestSettings({ theme: 'light', lastOpenedBookId: book.id });
    clearMemory();
    expect(db.books.toArray()).toEqual([]);
    await restoreGuestLibrary();
    expect(db.books.get(book.id)?.title).toBe('Local book');
    expect(db.posts.toArray()).toHaveLength(2);
    expect(db.originalPages.toArray()).toHaveLength(2);
    expect(await db.sourceFiles.get(book.id)?.blob.text()).toBe('hello');
    expect(db.settings.get('reader-settings')).toMatchObject({
      theme: 'light',
      lastOpenedBookId: book.id,
    });
  });

  it('upgrades the previous local database without deleting existing reading data', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(GUEST_DATABASE_NAME, 4);
      request.onupgradeneeded = () => {
        for (const name of ['books', 'posts', 'notes', 'settings'])
          request.result.createObjectStore(name, { keyPath: 'id' });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const connection = request.result;
        const transaction = connection.transaction(
          ['books', 'posts'],
          'readwrite'
        );
        transaction.objectStore('books').put(book);
        transaction.objectStore('posts').put({ ...posts[0], isRead: true });
        transaction.oncomplete = () => {
          connection.close();
          resolve();
        };
      };
    });
    await restoreGuestLibrary();
    expect(db.books.get(book.id)?.title).toBe('Local book');
    expect(db.posts.get(posts[0].id)?.isRead).toBe(true);
    expect(db.originalPages.toArray()).toEqual([]);
  });

  it('routes anonymous offline progress, bookmarks, notes and settings to local storage', async () => {
    await saveGuestBook(book, posts, pages, source());
    await setPostReadStatus(posts[0].id, true);
    await setOriginalPageReadStatus(pages[1].id, true);
    expect(await togglePostBookmark(posts[0].id)).toBe(true);
    const note = await addPostNote(book.id, posts[0].id, 0, 'First');
    await updatePostNote(note.id, 'Edited');
    await updateReaderSettings({ fontSize: 'lg' });
    clearMemory();
    await restoreGuestLibrary();
    expect(db.posts.get(posts[0].id)).toMatchObject({
      isRead: true,
      bookmarked: true,
    });
    expect(db.originalPages.get(pages[1].id)?.isRead).toBe(true);
    expect(db.notes.get(note.id)?.text).toBe('Edited');
    expect(db.books.get(book.id)).toMatchObject({
      readCount: 1,
      originalReadCount: 1,
      bookmarkedCount: 1,
    });
    expect(db.settings.get('reader-settings')?.fontSize).toBe('lg');
    for (const mock of Object.values(cloud))
      expect(mock).not.toHaveBeenCalled();
    await deletePostNote(note.id);
    await mutateGuestBook(book.id, 'reset');
    await mutateGuestBook(book.id, 'page_reset');
    await togglePostBookmark(posts[0].id);
    clearMemory();
    await restoreGuestLibrary();
    expect(db.posts.get(posts[0].id)).toMatchObject({
      isRead: false,
      bookmarked: false,
    });
    expect(db.originalPages.get(pages[1].id)?.isRead).toBe(false);
    expect(db.notes.toArray()).toEqual([]);
  });

  it('keeps guest data through account changes without persisting private account rows', async () => {
    await saveGuestBook(book, posts, pages, source());
    await setPostReadStatus(posts[0].id, true);
    setAccountSession('account-a');
    expect(db.books.toArray()).toEqual([]);
    db.books.put({ ...book, id: 'private-book', title: 'Private cloud book' });
    db.settings.put({ ...DEFAULT_READER_SETTINGS, theme: 'light' });
    await expect(restoreGuestLibrary()).rejects.toThrow('Biblioteka lokalna');
    setAccountSession(null);
    await restoreGuestLibrary();
    expect(db.books.toArray().map((value) => value.id)).toEqual([book.id]);
    expect(db.posts.get(posts[0].id)?.isRead).toBe(true);
    expect(db.settings.get('reader-settings')).toBeUndefined();
  });

  it('rejects an in-flight guest import when the account changes', async () => {
    const pending = saveGuestBook(book, posts, pages, source());
    setAccountSession('account-a');
    await expect(pending).rejects.toThrow('Tryb czytania został zmieniony');
    expect(db.books.toArray()).toEqual([]);
    setAccountSession(null);
    await restoreGuestLibrary();
    expect(db.books.toArray()).toEqual([]);
  });

  it('reads canonical persisted rows instead of overwriting progress from a stale tab', async () => {
    await saveGuestBook(book, posts, pages, source());
    await setPostReadStatus(posts[0].id, true);
    db.posts.update(posts[0].id, { isRead: false }); // stale view from another tab
    await togglePostBookmark(posts[1].id);
    expect(db.posts.get(posts[0].id)?.isRead).toBe(true);
    expect(db.posts.get(posts[1].id)?.bookmarked).toBe(true);
    await Promise.all([
      mutateGuestBook(book.id, 'read', { index: 0, value: true }),
      mutateGuestBook(book.id, 'read', { index: 1, value: true }),
    ]);
    expect(db.books.get(book.id)?.readCount).toBe(2);
  });

  it('does not resurrect deleted notes or books and removes stored source files', async () => {
    await saveGuestBook(book, posts, pages, source());
    await saveGuestSettings({ lastOpenedBookId: book.id });
    const note = await addPostNote(book.id, posts[0].id, 0, 'Note');
    await deletePostNote(note.id);
    await expect(
      mutateGuestBook(book.id, 'note_save', { note, requireExisting: true })
    ).rejects.toThrow('Notatka została usunięta');
    await deleteGuestBook(book.id);
    expect(await persistedSources()).toEqual([]);
    clearMemory();
    await restoreGuestLibrary();
    expect(db.books.toArray()).toEqual([]);
    expect(db.posts.toArray()).toEqual([]);
    expect(db.notes.toArray()).toEqual([]);
    expect(
      db.settings.get('reader-settings')?.lastOpenedBookId
    ).toBeUndefined();
    await expect(
      mutateGuestBook(book.id, 'read', { index: 0, value: true })
    ).rejects.toThrow('Książka została usunięta');
  });

  it('records daily reading streak activity in IndexedDB without double-counting already read items', async () => {
    await saveGuestBook(book, posts, pages, source());
    await setPostReadStatus(posts[0].id, true);
    await setPostReadStatus(posts[0].id, true); // already read -> no extra increment
    expect(db.readingDays.toArray()).toHaveLength(1);
    expect(db.readingDays.toArray()[0]).toMatchObject({
      pagesRead: 0,
      postsRead: 1,
      goalMet: false,
    });

    await setOriginalPageReadStatus(pages[0].id, true);
    clearMemory();
    await restoreGuestLibrary();
    expect(db.readingDays.toArray()).toHaveLength(1);
    expect(db.readingDays.toArray()[0]).toMatchObject({
      pagesRead: 1,
      postsRead: 1,
      goalMet: true,
    });
  });

  it('does not change RAM or silently pretend to save when storage is unavailable', async () => {
    await saveGuestBook(book, posts, pages, source());
    vi.stubGlobal('indexedDB', undefined);
    await expect(setPostReadStatus(posts[0].id, true)).rejects.toThrow(
      'Przeglądarka nie udostępnia'
    );
    expect(db.posts.get(posts[0].id)?.isRead).toBe(false);
  });
});
