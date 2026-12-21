import type { SupabaseClient } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';
import {
  db,
  DEFAULT_READER_SETTINGS,
  batchSessionChanges,
  removeSessionBook,
  requireAccountSession,
  assertAccountSession,
  getAccountSession,
  type AccountSession,
} from '../db/sessionStore';
import {
  ensureAccountCacheRestored,
  markCloudSynced,
  scheduleAccountCacheSync,
} from '../db/resumeCache';
import { getSupabaseConfig } from './supabase/config';
import { getLocalDateString, isDailyGoalMet } from './streak';
import type {
  Book,
  BookFormat,
  Note,
  ReaderSettings,
  ReadingActivityDay,
  SourceFileRecord,
} from '../types/book';
import type { Database, Json, Tables } from '../types/database.types';

function isRealSessionUser(
  user: { id?: string; __isUserNotAvailableProxy?: boolean } | null | undefined
): user is { id: string } {
  return Boolean(
    user && !user.__isUserNotAvailableProxy && typeof user.id === 'string'
  );
}

export type CloudSyncState = 'idle' | 'syncing' | 'synced' | 'error';
export interface CloudSyncStatus {
  state: CloudSyncState;
  lastSyncedAt: number | null;
  message?: string;
  error?: string;
}
export const CLOUD_ERROR_EVENT = 'threadbook:cloud-error';
const IDLE: CloudSyncStatus = { state: 'idle', lastSyncedAt: null };
let status = IDLE;
let statusAccount: AccountSession | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => (statusAccount === getAccountSession() ? status : IDLE);
export function useCloudSyncStatus() {
  return useSyncExternalStore(subscribe, snapshot, () => IDLE);
}
function publish(expected: AccountSession, next: CloudSyncStatus) {
  if (getAccountSession() !== expected) return;
  statusAccount = expected;
  status = next;
  for (const listener of listeners) listener();
}
let queueAccount: AccountSession | null = null;
let queue: Promise<unknown> = Promise.resolve();

export function assertOnline() {
  if (typeof navigator !== 'undefined' && !navigator.onLine)
    throw new Error(
      'Brak internetu. Zmiana nie została zapisana. Połącz się z siecią i spróbuj ponownie.'
    );
}
// Serialize refreshes and mutations on this device. Each request keeps its original
// access token, so an account change cannot redirect an in-flight write to another user.
async function cloudTask<T>(
  work: (
    client: SupabaseClient<Database>,
    account: AccountSession
  ) => Promise<T>
): Promise<T> {
  const expected = requireAccountSession();
  if (queueAccount !== expected) {
    queueAccount = expected;
    queue = Promise.resolve();
  }
  const task = queue
    .catch(() => {})
    .then(async () => {
      assertAccountSession(expected);
      publish(expected, {
        state: 'syncing',
        lastSyncedAt: snapshot().lastSyncedAt,
      });
      try {
        assertOnline();
        const config = getSupabaseConfig();
        if (!config) throw new Error('Brak konfiguracji połączenia z kontem.');
        const [{ getSupabaseBrowserClient }, { createClient }] =
          await Promise.all([
            import('./supabase/client'),
            import('@supabase/supabase-js'),
          ]);
        assertAccountSession(expected);
        const authClient = getSupabaseBrowserClient();
        if (!authClient)
          throw new Error('Brak konfiguracji połączenia z kontem.');
        const { data, error } = await authClient.auth.getSession();
        assertAccountSession(expected);
        let sessionUserId: string | null = null;
        if (data.session) {
          if (isRealSessionUser(data.session.user)) {
            sessionUserId = data.session.user.id;
          } else {
            const claimsRes = await authClient.auth
              .getClaims()
              .catch(() => null);
            const sub = claimsRes?.data?.claims?.sub;
            sessionUserId = typeof sub === 'string' ? sub : null;
          }
        }
        if (error || !data.session || sessionUserId !== expected.userId)
          throw new Error('Sesja wygasła. Zaloguj się ponownie.');
        const client = createClient<Database>(config.url, config.key, {
          accessToken: async () => data.session!.access_token,
          global: {
            fetch: (input, init) =>
              fetch(input, { ...init, cache: 'no-store' }),
          },
        });
        const result = await work(client, expected);
        assertAccountSession(expected);
        publish(expected, { state: 'synced', lastSyncedAt: Date.now() });
        return result;
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'Nie udało się zapisać danych na koncie.';
        publish(expected, {
          state: 'error',
          lastSyncedAt: snapshot().lastSyncedAt,
          error: message,
        });
        if (getAccountSession() === expected && typeof window !== 'undefined')
          window.dispatchEvent(
            new CustomEvent(CLOUD_ERROR_EVENT, { detail: message })
          );
        throw error;
      }
    });
  queue = task;
  return task;
}

export function buildStoragePath(
  userId: string,
  fileHash: string,
  format: BookFormat
): string {
  return `${userId}/${fileHash}.${format}`;
}
type UserBookRow = Tables<'user_books'>;
function bookFromRow(row: UserBookRow): Book {
  return {
    id: row.book_id,
    title: row.title,
    author: row.author,
    format: row.format as BookFormat,
    fileHash: row.file_hash,
    fileSize: row.file_size,
    totalPosts: row.total_posts,
    readCount: row.read_indices.length,
    bookmarkedCount: row.bookmarked_indices.length,
    originalPageCount: row.original_page_count ?? undefined,
    originalReadCount: row.original_read_pages.length,
    originalBookmarkedCount: row.original_bookmarked_pages.length,
    preferredView: row.preferred_view === 'original' ? 'original' : 'text',
    coverColor: row.cover_color,
    createdAt: row.created_at,
    lastReadAt: row.last_read_at,
  };
}
export function applyCloudBook(row: UserBookRow): void {
  const book = bookFromRow(row);
  const read = new Set(row.read_indices),
    bookmarks = new Set(row.bookmarked_indices);
  const pageRead = new Set(row.original_read_pages),
    pageBookmarks = new Set(row.original_bookmarked_pages);
  const notes: Note[] = (Array.isArray(row.notes) ? row.notes : []).flatMap(
    (value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return [];
      if (
        typeof value.id !== 'string' ||
        typeof value.text !== 'string' ||
        typeof value.postIndex !== 'number'
      )
        return [];
      const index = value.postIndex;
      return [
        {
          id: value.id,
          bookId: book.id,
          postId:
            index < 0 ? `${book.id}:page:${-index}` : `${book.id}:${index}`,
          postIndex: index,
          text: value.text,
          createdAt: Number(value.createdAt),
          updatedAt: Number(value.updatedAt),
        },
      ];
    }
  );
  batchSessionChanges(() => {
    db.books.put(book);
    for (const post of db.posts.where('bookId').equals(book.id).toArray())
      db.posts.update(post.id, {
        isRead: read.has(post.index),
        bookmarked: bookmarks.has(post.index),
      });
    for (const page of db.originalPages
      .where('bookId')
      .equals(book.id)
      .toArray())
      db.originalPages.update(page.id, {
        isRead: pageRead.has(page.pageNumber),
        bookmarked: pageBookmarks.has(page.pageNumber),
      });
    db.notes.where('bookId').equals(book.id).delete();
    db.notes.bulkAdd(notes);
  });
}

function recordLocalCloudReadingIncrement(kind: 'page' | 'post'): void {
  const today = getLocalDateString();
  const existing = db.readingDays.get(today);
  const pagesRead = (existing?.pagesRead ?? 0) + (kind === 'page' ? 1 : 0);
  const postsRead = (existing?.postsRead ?? 0) + (kind === 'post' ? 1 : 0);
  db.readingDays.put({
    date: today,
    pagesRead,
    postsRead,
    goalMet: Boolean(existing?.goalMet) || isDailyGoalMet(pagesRead, postsRead),
  });
}

export async function mutateCloudBook(
  bookId: string,
  action: string,
  payload: Record<string, unknown> = {}
): Promise<UserBookRow> {
  return cloudTask(async (client, expected) => {
    const idx = typeof payload.index === 'number' ? payload.index : null;
    const wasReadBefore =
      idx === null
        ? true
        : action === 'page_read'
          ? Boolean(db.originalPages.get(`${bookId}:page:${idx}`)?.isRead)
          : action === 'read'
            ? Boolean(db.posts.get(`${bookId}:${idx}`)?.isRead)
            : true;

    const { data, error } = await client.rpc('mutate_book', {
      p_book_id: bookId,
      p_action: action,
      p_payload: payload as Json,
    });
    if (error) throw new Error(error.message);
    assertAccountSession(expected);
    const row = data as unknown as UserBookRow;
    applyCloudBook(row);

    if (
      (action === 'page_read' || action === 'read') &&
      Boolean(payload.value) &&
      !wasReadBefore
    ) {
      recordLocalCloudReadingIncrement(
        action === 'page_read' ? 'page' : 'post'
      );
    }

    scheduleAccountCacheSync(expected.userId);
    return row;
  });
}

export async function saveCloudSettings(
  patch: Partial<Omit<ReaderSettings, 'id'>>
): Promise<void> {
  await cloudTask(async (client, expected) => {
    const { data, error } = await client.rpc('patch_reader_settings', {
      p_patch: JSON.parse(
        JSON.stringify({
          ...patch,
          ...('lastOpenedBookId' in patch
            ? { lastOpenedBookId: patch.lastOpenedBookId ?? null }
            : {}),
        })
      ) as Json,
    });
    if (error) throw new Error(error.message);
    assertAccountSession(expected);
    db.settings.put({
      ...DEFAULT_READER_SETTINGS,
      ...(data as object),
      id: 'reader-settings',
    });
    scheduleAccountCacheSync(expected.userId);
  });
}

export async function saveNewCloudBook(
  book: Book,
  source: SourceFileRecord
): Promise<void> {
  await cloudTask(async (client, expected) => {
    const path = buildStoragePath(expected.userId, book.fileHash, book.format);
    // Reserve quota before uploading. A failed or interrupted upload stays visible
    // in the catalog and can be removed, rather than silently consuming Storage.
    const { error: reserveError } = await client.from('user_books').insert({
      user_id: expected.userId,
      file_hash: book.fileHash,
      book_id: book.id,
      title: book.title,
      author: book.author,
      format: book.format,
      file_size: source.blob.size,
      storage_path: path,
      total_posts: book.totalPosts,
      original_page_count: book.originalPageCount,
      preferred_view: book.preferredView,
      cover_color: book.coverColor,
      created_at: book.createdAt,
      last_read_at: book.lastReadAt,
    });
    if (reserveError) throw new Error(reserveError.message);
    try {
      assertAccountSession(expected);
      const { error: uploadError } = await client.storage
        .from('books')
        .upload(path, await source.blob.arrayBuffer(), {
          contentType: source.mimeType,
          upsert: false,
        });
      if (uploadError) throw new Error(uploadError.message);
      const { error: readyError } = await client
        .from('user_books')
        .update({ storage_ready: true })
        .eq('user_id', expected.userId)
        .eq('book_id', book.id)
        .select('book_id')
        .single();
      if (readyError) throw new Error(readyError.message);
      assertAccountSession(expected);
    } catch (error) {
      // Best-effort compensation using the captured account token. Never remove
      // the reservation unless Storage confirms that the object was removed.
      const { error: cleanupError } = await client.storage
        .from('books')
        .remove([path]);
      if (!cleanupError)
        await client
          .from('user_books')
          .delete()
          .eq('user_id', expected.userId)
          .eq('book_id', book.id);
      throw error;
    }
  });
}

export async function deleteCloudBook(bookId: string): Promise<void> {
  await cloudTask(async (client, expected) => {
    const { data: row, error: readError } = await client
      .from('user_books')
      .select('storage_path')
      .eq('user_id', expected.userId)
      .eq('book_id', bookId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (row) {
      const { error: storageError } = await client.storage
        .from('books')
        .remove([row.storage_path]);
      if (storageError) throw new Error(storageError.message);
      const { error } = await client
        .from('user_books')
        .delete()
        .eq('user_id', expected.userId)
        .eq('book_id', bookId);
      if (error) throw new Error(error.message);
    }
    assertAccountSession(expected);
    removeSessionBook(bookId);
    scheduleAccountCacheSync(expected.userId, { syncSourceFiles: true });
  });
}

export async function syncWithCloud(): Promise<void> {
  await cloudTask(async (client, expected) => {
    await ensureAccountCacheRestored(expected.userId);
    assertAccountSession(expected);
    const [booksRes, settingsRes, readingDaysRes] = await Promise.all([
      client
        .from('user_books')
        .select('*')
        .eq('user_id', expected.userId)
        .order('last_read_at', { ascending: false }),
      client
        .from('user_settings')
        .select('settings')
        .eq('user_id', expected.userId)
        .maybeSingle(),
      client
        .from('reading_activity_days')
        .select('activity_date, pages_read, posts_read, goal_met')
        .eq('user_id', expected.userId)
        .order('activity_date', { ascending: false }),
    ]);
    if (booksRes.error) throw new Error(booksRes.error.message);
    if (settingsRes.error) throw new Error(settingsRes.error.message);
    assertAccountSession(expected);
    if (!readingDaysRes.error && Array.isArray(readingDaysRes.data)) {
      const normalizedDays: ReadingActivityDay[] = readingDaysRes.data
        .filter(
          (
            row
          ): row is {
            activity_date: string;
            pages_read: number;
            posts_read: number;
            goal_met: boolean;
          } =>
            Boolean(
              row &&
              typeof row.activity_date === 'string' &&
              typeof row.pages_read === 'number' &&
              typeof row.posts_read === 'number'
            )
        )
        .map((row) => ({
          date: row.activity_date,
          pagesRead: row.pages_read,
          postsRead: row.posts_read,
          goalMet:
            Boolean(row.goal_met) ||
            isDailyGoalMet(row.pages_read, row.posts_read),
        }));
      batchSessionChanges(() => {
        db.readingDays.clear();
        db.readingDays.bulkAdd(normalizedDays);
      });
    }
    const rows = booksRes.data;
    const remoteIds = new Set(rows.map((row) => row.book_id));
    for (const book of db.books.toArray())
      if (!remoteIds.has(book.id)) removeSessionBook(book.id);
    const failures: string[] = [];
    for (const row of rows) {
      const existingBook = db.books.get(row.book_id);
      const hasMatchingSource =
        Boolean(db.sourceFiles.get(row.book_id)) &&
        existingBook?.fileHash === row.file_hash;
      const hasExtractedContent =
        row.format === 'pdf'
          ? !row.original_page_count ||
            db.originalPages.where('bookId').equals(row.book_id).toArray()
              .length > 0
          : row.total_posts === 0 ||
            db.posts.where('bookId').equals(row.book_id).toArray().length > 0;
      applyCloudBook(row);
      if (!hasMatchingSource || !hasExtractedContent) {
        try {
          if (!row.storage_ready)
            throw new Error(
              'Przesyłanie pliku nie zostało ukończone. Usuń książkę i dodaj ją ponownie.'
            );
          const { data: blob, error } = await client.storage
            .from('books')
            .download(row.storage_path);
          if (error || !blob)
            throw new Error(error?.message ?? 'Nie udało się pobrać pliku.');
          assertAccountSession(expected);
          const { importBookFromCloudBlob } = await import('./bookImporter');
          assertAccountSession(expected);
          await importBookFromCloudBlob(blob, {
            bookId: row.book_id,
            fileHash: row.file_hash,
            title: row.title,
            author: row.author,
            format: row.format as BookFormat,
            preferredView:
              row.preferred_view === 'original' ? 'original' : 'text',
            coverColor: row.cover_color,
            createdAt: row.created_at,
            lastReadAt: row.last_read_at,
          });
          assertAccountSession(expected);
          applyCloudBook(row);
        } catch (error) {
          assertAccountSession(expected);
          const message =
            error instanceof Error
              ? error.message
              : 'Nie udało się wczytać książki.';
          db.books.update(row.book_id, { loadError: message });
          failures.push(`${row.title}: ${message}`);
        }
      }
    }
    db.settings.put({
      ...DEFAULT_READER_SETTINGS,
      ...(settingsRes.data?.settings as object),
      id: 'reader-settings',
    });
    markCloudSynced(expected.userId);
    scheduleAccountCacheSync(expected.userId, { syncSourceFiles: true });
    if (failures.length) throw new Error(failures.join(' '));
  });
}
