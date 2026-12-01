'use client';

import { useState, useSyncExternalStore } from 'react';
import type {
  Book,
  Note,
  OriginalPage,
  Post,
  ReaderSettings,
  ReadingActivityDay,
  SourceFileRecord,
} from '../types/book';

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  id: 'reader-settings',
  theme: 'dark',
  pdfPageColors: 'original',
  fontSize: 'md',
  lineSpacing: 'normal',
  showThreadLines: true,
  pdfScrollDirection: 'vertical',
};

let revision = 0;
const listeners = new Set<() => void>();
let batchDepth = 0;
function changed() {
  if (batchDepth) return;
  revision++;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => revision;
const serverSnapshot = () => 0;

// Reactive view of the current library. Guest data is persisted separately in IndexedDB;
// account data is persisted in Supabase and never written into the guest database.
class SessionTable<T> {
  private records = new Map<string, T>();
  constructor(private key: keyof T) {}
  get(id: string): T | undefined {
    return this.records.get(id);
  }
  toArray(): T[] {
    return [...this.records.values()];
  }
  put(value: T) {
    this.records.set(String(value[this.key]), value);
    changed();
  }
  bulkAdd(values: T[]) {
    for (const value of values)
      this.records.set(String(value[this.key]), value);
    changed();
  }
  update(id: string, patch: Partial<T>) {
    const value = this.records.get(id);
    if (value) this.put({ ...value, ...patch });
  }
  delete(id: string) {
    this.records.delete(id);
    changed();
  }
  clear() {
    this.records.clear();
    changed();
  }
  where<K extends keyof T>(key: K) {
    return {
      equals: (value: T[K]) => ({
        toArray: () => this.toArray().filter((row) => row[key] === value),
        sortBy: (sortKey: keyof T) =>
          sortRows(
            this.toArray().filter((row) => row[key] === value),
            sortKey
          ),
        delete: () => {
          for (const row of this.toArray())
            if (row[key] === value) this.records.delete(String(row[this.key]));
          changed();
        },
      }),
    };
  }
}
function sortRows<T>(rows: T[], key: keyof T): T[] {
  return rows.sort((a, b) =>
    a[key] === b[key] ? 0 : a[key] < b[key] ? -1 : 1
  );
}

export const db = {
  books: new SessionTable<Book>('id'),
  posts: new SessionTable<Post>('id'),
  originalPages: new SessionTable<OriginalPage>('id'),
  notes: new SessionTable<Note>('id'),
  sourceFiles: new SessionTable<SourceFileRecord>('bookId'),
  settings: new SessionTable<ReaderSettings>('id'),
  readingDays: new SessionTable<ReadingActivityDay>('date'),
};
export function batchSessionChanges(work: () => void) {
  batchDepth++;
  try {
    work();
  } finally {
    batchDepth--;
    changed();
  }
}
export function removeSessionBook(bookId: string) {
  batchSessionChanges(() => {
    db.posts.where('bookId').equals(bookId).delete();
    db.originalPages.where('bookId').equals(bookId).delete();
    db.notes.where('bookId').equals(bookId).delete();
    db.sourceFiles.delete(bookId);
    db.books.delete(bookId);
  });
}
export interface AccountSession {
  userId: string;
  generation: number;
}
let account: AccountSession | null = null;
let generation = 0;
export interface ReadingSession {
  userId: string | null;
  generation: number;
}
let readingSession: ReadingSession = { userId: null, generation };
let guestHydrated = false;
export function markGuestHydrated() {
  if (!account) guestHydrated = true;
}
export function isGuestHydrated(): boolean {
  return !account && guestHydrated;
}
export function setAccountSession(userId: string | null) {
  if (account?.userId === userId || (!account && userId === null)) return;
  generation++;
  guestHydrated = false;
  readingSession = { userId, generation };
  account = userId ? { userId, generation } : null;
  batchSessionChanges(() => {
    for (const table of Object.values(db)) table.clear();
  });
}
export function requireAccountSession(): AccountSession {
  if (!account) throw new Error('Zaloguj się, aby korzystać z biblioteki.');
  return account;
}
export function assertAccountSession(expected: AccountSession) {
  if (account !== expected)
    throw new Error('Konto zostało zmienione. Otwórz bibliotekę ponownie.');
}
export function getReaderSettings(): ReaderSettings {
  return db.settings.get('reader-settings') ?? DEFAULT_READER_SETTINGS;
}
function areDepsEqual(prev: unknown[], next: unknown[]): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return false;
  }
  return true;
}

export function useSessionQuery<T>(query: () => T, dependencies: unknown[]): T {
  const version = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  // Callers provide the identities used by the query; the revision covers every RAM update.
  const [cache, setCache] = useState(() => ({
    version,
    dependencies,
    value: query(),
  }));
  if (
    cache.version !== version ||
    !areDepsEqual(cache.dependencies, dependencies)
  ) {
    const value = query();
    setCache({ version, dependencies, value });
    return value;
  }
  return cache.value;
}
export function getAccountSession(): AccountSession | null {
  return account;
}

export function getReadingSession(): ReadingSession {
  return readingSession;
}
export function assertReadingSession(expected: ReadingSession) {
  if (readingSession !== expected)
    throw new Error(
      'Tryb czytania został zmieniony. Otwórz bibliotekę ponownie.'
    );
}
