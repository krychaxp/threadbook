import {
  db,
  getReaderSettings,
  requireAccountSession,
  assertAccountSession,
} from '../db/sessionStore';
import { mutateCloudBook, saveCloudSettings, syncWithCloud } from './cloudSync';
import { z } from 'zod';
import type { Note, ProgressExportPayload } from '../types/book';

export interface ProgressImportSummary {
  updatedBooks: number;
  matchedPosts: number;
  restoredNotes: number;
  unmatchedTitles: string[];
}

export async function buildProgressExport(): Promise<ProgressExportPayload> {
  const [books, settings] = await Promise.all([
    db.books.toArray(),
    getReaderSettings(),
  ]);

  const exportedBooks: ProgressExportPayload['books'] = [];

  for (const book of books) {
    const [posts, notes, originalPages] = await Promise.all([
      db.posts.where('bookId').equals(book.id).toArray(),
      db.notes.where('bookId').equals(book.id).toArray(),
      db.originalPages.where('bookId').equals(book.id).toArray(),
    ]);

    const readIndices = posts
      .filter((p) => p.isRead)
      .map((p) => p.index)
      .sort((a, b) => a - b);

    const bookmarkedIndices = posts
      .filter((p) => p.bookmarked)
      .map((p) => p.index)
      .sort((a, b) => a - b);

    const originalReadPages = originalPages
      .filter((p) => p.isRead)
      .map((p) => p.pageNumber)
      .sort((a, b) => a - b);

    const originalBookmarkedPages = originalPages
      .filter((p) => p.bookmarked)
      .map((p) => p.pageNumber)
      .sort((a, b) => a - b);

    exportedBooks.push({
      bookId: book.id,
      fileHash: book.fileHash,
      title: book.title,
      author: book.author,
      format: book.format,
      totalPosts: book.totalPosts,
      lastReadAt: book.lastReadAt,
      readIndices,
      bookmarkedIndices,
      ...(originalReadPages.length > 0 ? { originalReadPages } : {}),
      ...(originalBookmarkedPages.length > 0
        ? { originalBookmarkedPages }
        : {}),
      notes: notes.map((n) => ({
        postIndex: n.postIndex,
        text: n.text,
        createdAt: n.createdAt,
        updatedAt: n.updatedAt,
      })),
    });
  }

  return {
    version: 1,
    app: 'ThreadBook',
    exportedAt: new Date().toISOString(),
    settings: {
      theme: settings.theme,
      pdfPageColors: settings.pdfPageColors ?? 'original',
      fontSize: settings.fontSize,
      lineSpacing: settings.lineSpacing,
      showThreadLines: settings.showThreadLines,
      pdfScrollDirection: settings.pdfScrollDirection ?? 'vertical',
      lastOpenedBookId: settings.lastOpenedBookId,
    },
    books: exportedBooks,
  };
}

const indices = z.array(z.number().int().nonnegative());
const progressSchema = z.object({
  version: z.literal(1),
  app: z.literal('ThreadBook'),
  exportedAt: z.string(),
  settings: z
    .object({
      theme: z.enum(['light', 'dark']).optional(),
      pdfPageColors: z.enum(['original', 'inverted']).optional(),
      fontSize: z.enum(['sm', 'md', 'lg', 'xl']).optional(),
      lineSpacing: z.enum(['compact', 'normal', 'relaxed']).optional(),
      showThreadLines: z.boolean().optional(),
      pdfScrollDirection: z.enum(['vertical', 'horizontal']).optional(),
      lastOpenedBookId: z.string().optional(),
    })
    .optional(),
  books: z.array(
    z.object({
      bookId: z.string(),
      fileHash: z.string(),
      title: z.string(),
      author: z.string(),
      format: z.enum(['pdf', 'epub']),
      totalPosts: z.number().int().nonnegative(),
      lastReadAt: z.number().nonnegative(),
      readIndices: indices,
      bookmarkedIndices: indices,
      originalReadPages: indices.optional(),
      originalBookmarkedPages: indices.optional(),
      notes: z.array(
        z.object({
          postIndex: z.number().int(),
          text: z.string().trim().min(1),
          createdAt: z.number().nonnegative(),
          updatedAt: z.number().nonnegative(),
        })
      ),
    })
  ),
});
export function validateProgressPayload(raw: unknown): ProgressExportPayload {
  const result = progressSchema.safeParse(raw);
  if (!result.success)
    throw new Error('Nieprawidłowy format pliku eksportu ThreadBook.');
  return result.data;
}

export async function applyProgressImport(
  jsonText: string
): Promise<ProgressImportSummary> {
  const account = requireAccountSession();
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Nie udało się odczytać pliku JSON (błąd składni).');
  }
  const payload = validateProgressPayload(parsed);
  await syncWithCloud();
  assertAccountSession(account);
  const books = db.books.toArray();
  const summary: ProgressImportSummary = {
    updatedBooks: 0,
    matchedPosts: 0,
    restoredNotes: 0,
    unmatchedTitles: [],
  };
  for (const entry of payload.books) {
    const book = books.find((b) => b.fileHash === entry.fileHash);
    if (!book) {
      summary.unmatchedTitles.push(entry.title);
      continue;
    }
    const notes: Note[] = entry.notes
      .filter((n) =>
        n.postIndex >= 0
          ? n.postIndex < book.totalPosts
          : -n.postIndex <= (book.originalPageCount ?? 0)
      )
      .map((n) => ({
        ...n,
        id: crypto.randomUUID(),
        bookId: book.id,
        postId:
          n.postIndex < 0
            ? `${book.id}:page:${-n.postIndex}`
            : `${book.id}:${n.postIndex}`,
      }));
    assertAccountSession(account);
    await mutateCloudBook(book.id, 'restore', { ...entry, notes });
    summary.updatedBooks++;
    summary.matchedPosts += entry.readIndices.length;
    summary.restoredNotes += notes.length;
  }
  if (payload.settings) {
    assertAccountSession(account);
    const { lastOpenedBookId, ...settings } = payload.settings;
    const importedBook = payload.books.find(
      (book) => book.bookId === lastOpenedBookId
    );
    const match = books.find(
      (book) => book.fileHash === importedBook?.fileHash
    );
    await saveCloudSettings({
      ...settings,
      ...(match ? { lastOpenedBookId: match.id } : {}),
    });
  }
  return summary;
}
