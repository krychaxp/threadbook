import {
  batchSessionChanges,
  db,
  DEFAULT_READER_SETTINGS,
  getAccountSession,
  getReaderSettings,
} from './sessionStore';
import type {
  Book,
  Note,
  OriginalPage,
  Post,
  ReaderSettings,
  ReadingActivityDay,
  SourceFileRecord,
} from '../types/book';

export const RESUME_META_KEY = 'threadbook:resume-meta:v1';
export const RESUME_PREVIEW_KEY = 'threadbook:resume-preview:v1';
export const GUEST_POSITIONS_KEY = 'threadbook:guest-positions:v1';
export const ACCOUNT_CACHE_DB_NAME = 'ThreadBookAccountCache';

const ACCOUNT_CACHE_STORES = [
  'meta',
  'books',
  'posts',
  'originalPages',
  'notes',
  'settings',
  'readingDays',
  'sourceFiles',
] as const;

export interface ResumePosition {
  pageNumber?: number;
  postIndex?: number;
  updatedAt: number;
}

export interface ResumeMeta {
  version: 1;
  ownerMode: 'guest' | 'account';
  ownerId: string | null;
  settings: ReaderSettings;
  books: Book[];
  positions: Record<string, ResumePosition>;
  updatedAt: number;
}

export interface ResumePagePreview {
  ownerMode: 'guest' | 'account';
  ownerId: string | null;
  bookId: string;
  pageNumber: number;
  dataUrl: string;
  width: number;
  height: number;
  updatedAt: number;
}

interface AccountCacheMetaRecord {
  id: 'owner';
  userId: string;
  updatedAt: number;
}

let pendingNavigationOwnerOverride: {
  lastOpenedBookId: string | undefined;
  updatedAt: number;
} | null = null;

export function markPendingLastOpenedBookId(bookId: string | undefined) {
  pendingNavigationOwnerOverride = {
    lastOpenedBookId: bookId,
    updatedAt: Date.now(),
  };
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readJson<T>(key: string): T | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota or privacy-mode storage failures; cache is strictly best-effort.
  }
}

function removeStorageKey(key: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage removal errors.
  }
}

function stripTransientBookFields(book: Book): Book {
  const { loadError: _ignored, ...rest } = book;
  return rest;
}

function readGuestPositions(): Record<string, ResumePosition> {
  const parsed = readJson<Record<string, ResumePosition>>(GUEST_POSITIONS_KEY);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed
    : {};
}

export function readResumeMeta(): ResumeMeta | null {
  const parsed = readJson<ResumeMeta>(RESUME_META_KEY);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.version !== 1 ||
    (parsed.ownerMode !== 'guest' && parsed.ownerMode !== 'account') ||
    !Array.isArray(parsed.books) ||
    !parsed.settings ||
    typeof parsed.settings !== 'object'
  ) {
    return null;
  }
  return {
    ...parsed,
    ownerId: typeof parsed.ownerId === 'string' ? parsed.ownerId : null,
    settings: {
      ...DEFAULT_READER_SETTINGS,
      ...parsed.settings,
      id: 'reader-settings',
    },
    positions:
      parsed.positions && typeof parsed.positions === 'object'
        ? parsed.positions
        : {},
  };
}

export function syncResumeMetaSnapshot(
  ownerId: string | null,
  books: Book[],
  settings: ReaderSettings
): void {
  const ownerMode = ownerId ? 'account' : 'guest';
  const existing = readResumeMeta();
  const sameOwner =
    existing &&
    existing.ownerMode === ownerMode &&
    existing.ownerId === ownerId;

  const basePositions = sameOwner
    ? existing.positions
    : ownerMode === 'guest'
      ? readGuestPositions()
      : {};

  const validBookIds = new Set(books.map((b) => b.id));
  const positions: Record<string, ResumePosition> = {};
  for (const [bookId, pos] of Object.entries(basePositions)) {
    if (validBookIds.has(bookId)) {
      positions[bookId] = pos;
    }
  }

  writeJson(RESUME_META_KEY, {
    version: 1,
    ownerMode,
    ownerId,
    settings: {
      ...DEFAULT_READER_SETTINGS,
      ...settings,
      id: 'reader-settings',
    },
    books: books.map(stripTransientBookFields),
    positions,
    updatedAt: Date.now(),
  } satisfies ResumeMeta);

  if (ownerMode === 'guest') {
    writeJson(GUEST_POSITIONS_KEY, positions);
  }
}

export function clearAccountResumeMeta(): void {
  const existing = readResumeMeta();
  if (existing?.ownerMode === 'account') {
    removeStorageKey(RESUME_META_KEY);
  }
  const preview = readJson<ResumePagePreview>(RESUME_PREVIEW_KEY);
  if (preview?.ownerMode === 'account') {
    removeStorageKey(RESUME_PREVIEW_KEY);
  }
}

export function getBookResumePosition(bookId: string): ResumePosition | null {
  const sessionOwner = getAccountSession()?.userId ?? null;
  const meta = readResumeMeta();
  if (meta && meta.ownerId === sessionOwner && meta.positions[bookId]) {
    return meta.positions[bookId];
  }
  if (!sessionOwner) {
    const guestPositions = readGuestPositions();
    if (guestPositions[bookId]) return guestPositions[bookId];
  }
  return null;
}

export function recordBookPosition(
  bookId: string,
  patch: { pageNumber?: number; postIndex?: number }
): void {
  const ownerId = getAccountSession()?.userId ?? null;
  const ownerMode = ownerId ? 'account' : 'guest';
  const existing = readResumeMeta();
  const sameOwner =
    existing &&
    existing.ownerMode === ownerMode &&
    existing.ownerId === ownerId;

  const baseMeta: ResumeMeta = sameOwner
    ? existing
    : {
        version: 1,
        ownerMode,
        ownerId,
        settings: getReaderSettings(),
        books: db.books.toArray().map(stripTransientBookFields),
        positions: ownerMode === 'guest' ? readGuestPositions() : {},
        updatedAt: Date.now(),
      };

  const prev = baseMeta.positions[bookId];
  const nextPos: ResumePosition = {
    ...prev,
    ...(patch.pageNumber !== undefined ? { pageNumber: patch.pageNumber } : {}),
    ...(patch.postIndex !== undefined ? { postIndex: patch.postIndex } : {}),
    updatedAt: Date.now(),
  };

  if (
    prev &&
    prev.pageNumber === nextPos.pageNumber &&
    prev.postIndex === nextPos.postIndex
  ) {
    return;
  }

  const nextPositions = {
    ...baseMeta.positions,
    [bookId]: nextPos,
  };

  writeJson(RESUME_META_KEY, {
    ...baseMeta,
    positions: nextPositions,
    updatedAt: Date.now(),
  } satisfies ResumeMeta);

  if (ownerMode === 'guest') {
    writeJson(GUEST_POSITIONS_KEY, nextPositions);
  }
}

export function readResumePagePreview(
  bookId: string,
  pageNumber: number
): ResumePagePreview | null {
  const ownerId = getAccountSession()?.userId ?? null;
  const parsed = readJson<ResumePagePreview>(RESUME_PREVIEW_KEY);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.bookId !== bookId ||
    parsed.pageNumber !== pageNumber ||
    parsed.ownerId !== ownerId ||
    typeof parsed.dataUrl !== 'string' ||
    !parsed.dataUrl.startsWith('data:image/')
  ) {
    return null;
  }
  return parsed;
}

export function writeResumePagePreview(
  preview: Omit<ResumePagePreview, 'ownerMode' | 'ownerId' | 'updatedAt'>
): void {
  if (
    !preview.dataUrl.startsWith('data:image/') ||
    preview.dataUrl.length <= 32 ||
    preview.dataUrl.length > 300_000
  ) {
    return;
  }
  const ownerId = getAccountSession()?.userId ?? null;
  writeJson(RESUME_PREVIEW_KEY, {
    ...preview,
    ownerMode: ownerId ? 'account' : 'guest',
    ownerId,
    updatedAt: Date.now(),
  } satisfies ResumePagePreview);
}

export function clearResumePagePreview(): void {
  removeStorageKey(RESUME_PREVIEW_KEY);
}

export function captureCanvasPreview(
  canvas: HTMLCanvasElement
): { dataUrl: string; width: number; height: number } | null {
  if (
    typeof document === 'undefined' ||
    canvas.width <= 0 ||
    canvas.height <= 0
  ) {
    return null;
  }
  const cssWidth = parseFloat(canvas.style.width) || canvas.width;
  const cssHeight = parseFloat(canvas.style.height) || canvas.height;
  try {
    const maxWidth = 720;
    let source: HTMLCanvasElement = canvas;
    if (canvas.width > maxWidth) {
      const scale = maxWidth / canvas.width;
      const scaled = document.createElement('canvas');
      scaled.width = Math.max(1, Math.round(canvas.width * scale));
      scaled.height = Math.max(1, Math.round(canvas.height * scale));
      const ctx = scaled.getContext('2d', { alpha: false });
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, scaled.width, scaled.height);
        ctx.drawImage(canvas, 0, 0, scaled.width, scaled.height);
        source = scaled;
      }
    }
    let dataUrl = source.toDataURL('image/webp', 0.72);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = source.toDataURL('image/jpeg', 0.72);
    }
    if (!dataUrl.startsWith('data:image/') || dataUrl.length <= 32) {
      return null;
    }
    return { dataUrl, width: cssWidth, height: cssHeight };
  } catch {
    return null;
  }
}

let accountCacheQueue: Promise<unknown> = Promise.resolve();
let cloudSyncedSessionGeneration: number | null = null;
const restorePromises = new Map<string, Promise<boolean>>();

export function markCloudSynced(userId: string): void {
  const session = getAccountSession();
  if (session && session.userId === userId) {
    cloudSyncedSessionGeneration = session.generation;
  }
}

export function hasCloudSynced(userId: string): boolean {
  const session = getAccountSession();
  return Boolean(
    session &&
    session.userId === userId &&
    cloudSyncedSessionGeneration === session.generation
  );
}

function openAccountCacheDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(ACCOUNT_CACHE_DB_NAME, 2);
      request.onupgradeneeded = () => {
        for (const name of ACCOUNT_CACHE_STORES) {
          if (!request.result.objectStoreNames.contains(name)) {
            request.result.createObjectStore(name, {
              keyPath:
                name === 'sourceFiles'
                  ? 'bookId'
                  : name === 'readingDays'
                    ? 'date'
                    : 'id',
            });
          }
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readIdb<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbTransactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

function enqueueAccountCacheTask<T>(work: () => Promise<T>): Promise<T> {
  const task = accountCacheQueue.catch(() => {}).then(work);
  accountCacheQueue = task;
  return task;
}

export function restoreAccountCache(userId: string): Promise<boolean> {
  const session = getAccountSession();
  const key = `${userId}:${session?.generation ?? 'none'}`;
  const existing = restorePromises.get(key);
  if (existing) return existing;

  const promise = enqueueAccountCacheTask(async () => {
    const current = getAccountSession();
    if (!current || current.userId !== userId || hasCloudSynced(userId)) {
      return false;
    }
    const connection = await openAccountCacheDatabase();
    if (!connection) return false;
    try {
      const transaction = connection.transaction(
        ACCOUNT_CACHE_STORES,
        'readonly'
      );
      const done = idbTransactionDone(transaction);
      const [
        meta,
        books,
        posts,
        originalPages,
        notes,
        settings,
        readingDays,
        sourceFiles,
      ] = await Promise.all([
        readIdb<AccountCacheMetaRecord | undefined>(
          transaction.objectStore('meta').get('owner')
        ),
        readIdb<Book[]>(transaction.objectStore('books').getAll()),
        readIdb<Post[]>(transaction.objectStore('posts').getAll()),
        readIdb<OriginalPage[]>(
          transaction.objectStore('originalPages').getAll()
        ),
        readIdb<Note[]>(transaction.objectStore('notes').getAll()),
        readIdb<ReaderSettings[]>(transaction.objectStore('settings').getAll()),
        readIdb<ReadingActivityDay[]>(
          transaction.objectStore('readingDays').getAll()
        ),
        readIdb<SourceFileRecord[]>(
          transaction.objectStore('sourceFiles').getAll()
        ),
      ]);
      await done;

      const latest = getAccountSession();
      if (
        !latest ||
        latest.userId !== userId ||
        latest.generation !== current.generation ||
        hasCloudSynced(userId) ||
        !meta ||
        meta.userId !== userId
      ) {
        return false;
      }

      batchSessionChanges(() => {
        db.books.clear();
        db.books.bulkAdd(books);
        db.posts.clear();
        db.posts.bulkAdd(posts);
        db.originalPages.clear();
        db.originalPages.bulkAdd(originalPages);
        db.notes.clear();
        db.notes.bulkAdd(notes);
        db.settings.clear();
        const cachedSettings = settings[0];
        if (cachedSettings) {
          const override = pendingNavigationOwnerOverride;
          db.settings.put(
            override
              ? {
                  ...DEFAULT_READER_SETTINGS,
                  ...cachedSettings,
                  lastOpenedBookId: override.lastOpenedBookId,
                  id: 'reader-settings',
                }
              : cachedSettings
          );
        }
        db.readingDays.clear();
        db.readingDays.bulkAdd(readingDays);
        db.sourceFiles.clear();
        db.sourceFiles.bulkAdd(sourceFiles);
      });
      return true;
    } catch {
      return false;
    } finally {
      connection.close();
    }
  }).finally(() => {
    if (restorePromises.get(key) === promise) {
      restorePromises.delete(key);
    }
  });

  restorePromises.set(key, promise);
  return promise;
}

export async function ensureAccountCacheRestored(
  userId: string
): Promise<void> {
  const session = getAccountSession();
  const key = `${userId}:${session?.generation ?? 'none'}`;
  const inFlight = restorePromises.get(key);
  if (inFlight) {
    await inFlight.catch(() => false);
  } else if (
    session?.userId === userId &&
    !hasCloudSynced(userId) &&
    db.sourceFiles.toArray().length === 0
  ) {
    await restoreAccountCache(userId).catch(() => false);
  }
}

export function scheduleAccountCacheSync(
  userId: string,
  options: { syncSourceFiles?: boolean } = {}
): void {
  const session = getAccountSession();
  if (!session || session.userId !== userId) return;

  const books = db.books.toArray().map(stripTransientBookFields);
  const posts = db.posts.toArray();
  const originalPages = db.originalPages.toArray();
  const notes = db.notes.toArray();
  const settings = db.settings.toArray();
  const readingDays = db.readingDays.toArray();
  const sourceFiles = options.syncSourceFiles ? db.sourceFiles.toArray() : null;

  syncResumeMetaSnapshot(userId, books, settings[0] ?? DEFAULT_READER_SETTINGS);

  void enqueueAccountCacheTask(async () => {
    const current = getAccountSession();
    if (!current || current.userId !== userId) return;
    const connection = await openAccountCacheDatabase();
    if (!connection) return;
    try {
      const storesToWrite = options.syncSourceFiles
        ? ACCOUNT_CACHE_STORES
        : ([
            'meta',
            'books',
            'posts',
            'originalPages',
            'notes',
            'settings',
            'readingDays',
          ] as const);
      const transaction = connection.transaction(storesToWrite, 'readwrite');
      const done = idbTransactionDone(transaction);

      const metaStore = transaction.objectStore('meta');
      metaStore.put({
        id: 'owner',
        userId,
        updatedAt: Date.now(),
      } satisfies AccountCacheMetaRecord);

      const replaceStore = <T>(
        name: (typeof storesToWrite)[number],
        rows: T[]
      ) => {
        const store = transaction.objectStore(name);
        store.clear();
        for (const row of rows) store.put(row);
      };

      replaceStore('books', books);
      replaceStore('posts', posts);
      replaceStore('originalPages', originalPages);
      replaceStore('notes', notes);
      replaceStore('settings', settings);
      replaceStore('readingDays', readingDays);

      if (sourceFiles) {
        const sfStore = transaction.objectStore('sourceFiles');
        const existingKeys = await readIdb<IDBValidKey[]>(sfStore.getAllKeys());
        const keepMap = new Map(sourceFiles.map((f) => [f.bookId, f]));
        for (const key of existingKeys) {
          if (!keepMap.has(String(key))) {
            sfStore.delete(key);
          }
        }
        for (const file of sourceFiles) {
          const existingRecord = await readIdb<SourceFileRecord | undefined>(
            sfStore.get(file.bookId)
          );
          if (!existingRecord || existingRecord.createdAt !== file.createdAt) {
            sfStore.put(file);
          }
        }
      }

      await done;
    } catch {
      // Cache persistence is best-effort.
    } finally {
      connection.close();
    }
  });
}

export function clearAccountCache(): Promise<void> {
  cloudSyncedSessionGeneration = null;
  clearAccountResumeMeta();
  return enqueueAccountCacheTask(async () => {
    const connection = await openAccountCacheDatabase();
    if (!connection) return;
    try {
      const transaction = connection.transaction(
        ACCOUNT_CACHE_STORES,
        'readwrite'
      );
      const done = idbTransactionDone(transaction);
      for (const name of ACCOUNT_CACHE_STORES) {
        transaction.objectStore(name).clear();
      }
      await done;
    } catch {
      // Ignore cleanup errors.
    } finally {
      connection.close();
    }
  });
}
