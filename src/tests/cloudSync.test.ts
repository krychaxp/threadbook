import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  db,
  setAccountSession,
  getAccountSession,
  assertAccountSession,
  requireAccountSession,
} from '../db/sessionStore';
import type { Tables } from '../types/database.types';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  storage: vi.fn(),
  getSession: vi.fn(),
  createClient: vi.fn(),
  importBook: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
vi.mock('../lib/supabase/client', () => ({
  getSupabaseBrowserClient: () => ({ auth: { getSession: mocks.getSession } }),
}));
vi.mock('../lib/supabase/config', () => ({
  getSupabaseConfig: () => ({
    url: 'https://test.supabase.co',
    key: 'public-test-key',
  }),
}));
vi.mock('../lib/bookImporter', () => ({
  importBookFromCloudBlob: mocks.importBook,
}));
import {
  applyCloudBook,
  mutateCloudBook,
  deleteCloudBook,
  saveNewCloudBook,
  syncWithCloud,
} from '../lib/cloudSync';

function row(): Tables<'user_books'> {
  return {
    user_id: 'account-a',
    book_id: 'book-a',
    file_hash: 'hash-a',
    title: 'Book',
    author: 'Author',
    format: 'pdf',
    file_size: 100,
    storage_path: 'account-a/hash-a.pdf',
    storage_ready: true,
    total_posts: 3,
    original_page_count: 3,
    preferred_view: 'original',
    cover_color: '#000000',
    read_indices: [1],
    bookmarked_indices: [1],
    original_read_pages: [2],
    original_bookmarked_pages: [2],
    notes: [
      { id: 'note-a', postIndex: 1, text: 'Old', createdAt: 1, updatedAt: 1 },
    ],
    created_at: 1,
    last_read_at: 1,
    updated_at: new Date(1).toISOString(),
  };
}
function seed() {
  applyCloudBook(row());
  db.posts.put({
    id: 'book-a:1',
    bookId: 'book-a',
    index: 1,
    content: 'text',
    chapterTitle: '',
    chapterIndex: 0,
    isRead: true,
    bookmarked: true,
  });
  db.originalPages.put({
    id: 'book-a:page:2',
    bookId: 'book-a',
    pageNumber: 2,
    isRead: true,
    bookmarked: true,
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  setAccountSession(null);
  setAccountSession('account-a');
  mocks.getSession.mockResolvedValue({
    data: {
      session: { user: { id: 'account-a' }, access_token: 'captured-a-token' },
    },
    error: null,
  });
  mocks.createClient.mockReturnValue({
    rpc: mocks.rpc,
    from: mocks.from,
    storage: { from: mocks.storage },
  });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(() => {
  setAccountSession(null);
  vi.restoreAllMocks();
});

describe('cloud persistence with disposable session memory', () => {
  it('replaces reset/bookmark/note state exactly, retaining note IDs for edits', () => {
    seed();
    const remote = {
      ...row(),
      read_indices: [],
      bookmarked_indices: [],
      original_read_pages: [],
      original_bookmarked_pages: [],
      notes: [],
    };
    applyCloudBook(remote);
    expect(db.posts.get('book-a:1')).toMatchObject({
      isRead: false,
      bookmarked: false,
    });
    expect(db.originalPages.get('book-a:page:2')).toMatchObject({
      isRead: false,
      bookmarked: false,
    });
    expect(db.notes.toArray()).toEqual([]);
    expect(db.books.get('book-a')).toMatchObject({
      readCount: 0,
      originalReadCount: 0,
    });
    applyCloudBook(row());
    applyCloudBook({
      ...row(),
      notes: [
        {
          id: 'note-a',
          postIndex: 1,
          text: 'Edited',
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    });
    expect(db.notes.toArray()).toHaveLength(1);
    expect(db.notes.get('note-a')?.text).toBe('Edited');
  });

  it('keeps the last confirmed state on failed writes and does not upload book files', async () => {
    seed();
    mocks.rpc.mockResolvedValue({ error: { message: 'Network failed' } });
    await expect(mutateCloudBook('book-a', 'reset')).rejects.toThrow(
      'Network failed'
    );
    expect(db.posts.get('book-a:1')?.isRead).toBe(true);
    expect(mocks.storage).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('refuses offline mutations before making requests', async () => {
    seed();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(mutateCloudBook('book-a', 'reset')).rejects.toThrow(
      'Brak internetu'
    );
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(db.posts.get('book-a:1')?.isRead).toBe(true);
  });

  it('clears all account data on sign-out and rejects stale session handles', () => {
    seed();
    const account = requireAccountSession();
    db.settings.put({
      id: 'reader-settings',
      theme: 'light',
      fontSize: 'lg',
      lineSpacing: 'normal',
      showThreadLines: false,
    });
    db.sourceFiles.put({
      bookId: 'book-a',
      mimeType: 'application/pdf',
      blob: new Blob(['private']),
      createdAt: 1,
    });
    setAccountSession(null);
    expect(getAccountSession()).toBeNull();
    for (const table of Object.values(db)) expect(table.toArray()).toEqual([]);
    expect(() => assertAccountSession(account)).toThrow(
      'Konto zostało zmienione'
    );
  });

  it('does not apply a late response to another account, and pins requests to their original token', async () => {
    seed();
    let resolve!: (value: unknown) => void;
    mocks.rpc.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    );
    const pending = mutateCloudBook('book-a', 'reset');
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
    const options = mocks.createClient.mock.calls[0][2];
    expect(await options.accessToken()).toBe('captured-a-token');
    setAccountSession('account-b');
    resolve({ data: { ...row(), read_indices: [] }, error: null });
    await expect(pending).rejects.toThrow('Konto zostało zmienione');
    expect(db.books.toArray()).toEqual([]);
    expect(db.notes.toArray()).toEqual([]);
  });

  it('serializes pending mutations and continues after an error', async () => {
    seed();
    let resolve!: (value: unknown) => void;
    mocks.rpc
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          })
      )
      .mockResolvedValue({ data: { ...row(), read_indices: [] }, error: null });
    const first = mutateCloudBook('book-a', 'reset');
    const second = mutateCloudBook('book-a', 'page_reset');
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(1));
    resolve({ error: { message: 'temporary failure' } });
    await expect(first).rejects.toThrow('temporary failure');
    await second;
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it('does not remove metadata or memory when deleting the Storage object fails', async () => {
    seed();
    const deletion = vi.fn();
    // Fluent select filters return the same query builder.
    const query = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: async () => ({
        data: { storage_path: row().storage_path },
        error: null,
      }),
    };
    mocks.from.mockReturnValue({ select: () => query, delete: deletion });
    mocks.storage.mockReturnValue({
      remove: async () => ({ error: { message: 'Storage unavailable' } }),
    });
    await expect(deleteCloudBook('book-a')).rejects.toThrow(
      'Storage unavailable'
    );
    expect(deletion).not.toHaveBeenCalled();
    expect(db.books.get('book-a')).toBeDefined();
  });

  it('does not upload bytes when quota reservation fails', async () => {
    seed();
    mocks.from.mockReturnValue({
      insert: async () => ({ error: { message: 'BOOK_LIMIT_REACHED' } }),
    });
    await expect(
      saveNewCloudBook(db.books.get('book-a')!, {
        bookId: 'book-a',
        blob: new Blob(['data']),
        mimeType: 'application/pdf',
        createdAt: 1,
      })
    ).rejects.toThrow('BOOK_LIMIT_REACHED');
    expect(mocks.storage).not.toHaveBeenCalled();
  });

  it('refresh removes remotely deleted books without sending local copies back', async () => {
    seed();
    const query = {
      eq: vi.fn().mockReturnThis(),
      order: async () => ({ data: [], error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
    };
    mocks.from.mockReturnValue({ select: () => query });
    await syncWithCloud();
    expect(db.books.toArray()).toEqual([]);
    expect(db.posts.toArray()).toEqual([]);
    expect(mocks.storage).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
