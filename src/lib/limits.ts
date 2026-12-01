import { BookImportError, type Book } from '../types/book';

export const MAX_BOOKS_PER_USER = 5;
export const MAX_STORAGE_BYTES = 50 * 1024 * 1024; // 50 MB (52,428,800 bytes)
export const PDF_COMPRESSION_THRESHOLD_BYTES = 10 * 1024 * 1024; // 10 MB

export interface StorageQuotaStats {
  bookCount: number;
  maxBooks: number;
  usedBytes: number;
  maxBytes: number;
  remainingBooks: number;
  remainingBytes: number;
  usagePercent: number;
  isBookLimitReached: boolean;
  isStorageFull: boolean;
}

export function calculateStorageQuota(
  books: ReadonlyArray<Pick<Book, 'fileSize'>>
): StorageQuotaStats {
  const bookCount = books.length;
  const usedBytes = books.reduce(
    (sum, book) => sum + Math.max(0, book.fileSize ?? 0),
    0
  );
  const remainingBooks = Math.max(0, MAX_BOOKS_PER_USER - bookCount);
  const remainingBytes = Math.max(0, MAX_STORAGE_BYTES - usedBytes);
  const usagePercent = Math.min(
    100,
    Math.round((usedBytes / MAX_STORAGE_BYTES) * 100)
  );

  return {
    bookCount,
    maxBooks: MAX_BOOKS_PER_USER,
    usedBytes,
    maxBytes: MAX_STORAGE_BYTES,
    remainingBooks,
    remainingBytes,
    usagePercent,
    isBookLimitReached: bookCount >= MAX_BOOKS_PER_USER,
    isStorageFull: remainingBytes <= 0,
  };
}

export function formatMegabytes(bytes: number, decimals = 1): string {
  const mb = Math.max(0, bytes) / (1024 * 1024);
  return `${mb.toFixed(decimals)} MB`;
}

export function assertCanAddBookWithSize(
  existingBooks: ReadonlyArray<Pick<Book, 'fileHash' | 'fileSize'>>,
  newFileSize: number,
  newFileHash?: string
): void {
  const filtered = newFileHash
    ? existingBooks.filter((b) => b.fileHash !== newFileHash)
    : existingBooks;

  if (filtered.length >= MAX_BOOKS_PER_USER) {
    throw new BookImportError(
      'BOOK_LIMIT_REACHED',
      `Osiągnięto limit ${MAX_BOOKS_PER_USER} książek w profilu. Usuń jedną z książek z biblioteki, aby dodać nową.`
    );
  }

  const usedBytes = filtered.reduce(
    (sum, b) => sum + Math.max(0, b.fileSize ?? 0),
    0
  );

  if (usedBytes + newFileSize > MAX_STORAGE_BYTES) {
    const remainingMb = formatMegabytes(
      Math.max(0, MAX_STORAGE_BYTES - usedBytes)
    );
    const fileMb = formatMegabytes(newFileSize);
    throw new BookImportError(
      'STORAGE_LIMIT_EXCEEDED',
      `Plik po przetworzeniu zajmuje ${fileMb}, a w limicie 50 MB pozostało ${remainingMb}. Usuń starszą książkę lub wgraj mniejszy plik.`
    );
  }
}
