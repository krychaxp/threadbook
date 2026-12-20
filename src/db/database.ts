import {
  mutateCloudBook,
  saveCloudSettings,
  deleteCloudBook,
} from '../lib/cloudSync';
import { listeningKey, saveListeningPoint } from './audiobookResume';
import { db, getAccountSession } from './sessionStore';
import {
  mutateGuestBook,
  saveGuestSettings,
  deleteGuestBook,
} from './guestStore';
import type { BookViewMode, Note, ReaderSettings } from '../types/book';
export { db, DEFAULT_READER_SETTINGS, getReaderSettings } from './sessionStore';

export async function updateReaderSettings(
  patch: Partial<Omit<ReaderSettings, 'id'>>
): Promise<void> {
  if (getAccountSession()) await saveCloudSettings(patch);
  else await saveGuestSettings(patch);
}
export async function setPostReadStatus(
  postId: string,
  isRead: boolean
): Promise<void> {
  const post = db.posts.get(postId);
  if (post)
    await mutateBook(post.bookId, 'read', {
      index: post.index,
      value: isRead,
    });
}
export async function togglePostBookmark(postId: string): Promise<boolean> {
  const post = db.posts.get(postId);
  if (!post) return false;
  const row = await mutateBook(post.bookId, 'bookmark', {
    index: post.index,
  });
  return row.bookmarked_indices.includes(post.index);
}
export async function setOriginalPageReadStatus(
  pageId: string,
  isRead: boolean
): Promise<void> {
  const page = db.originalPages.get(pageId);
  if (page)
    await mutateBook(page.bookId, 'page_read', {
      index: page.pageNumber,
      value: isRead,
    });
}
export async function toggleOriginalPageBookmark(
  pageId: string
): Promise<boolean> {
  const page = db.originalPages.get(pageId);
  if (!page) return false;
  const row = await mutateBook(page.bookId, 'page_bookmark', {
    index: page.pageNumber,
  });
  return row.original_bookmarked_pages.includes(page.pageNumber);
}
export async function addPostNote(
  bookId: string,
  postId: string,
  postIndex: number,
  text: string
): Promise<Note> {
  const now = Date.now();
  const note: Note = {
    id: crypto.randomUUID(),
    bookId,
    postId,
    postIndex,
    text: text.trim(),
    createdAt: now,
    updatedAt: now,
  };
  await mutateBook(bookId, 'note_save', { note });
  return note;
}
export async function updatePostNote(
  noteId: string,
  text: string
): Promise<void> {
  const note = db.notes.get(noteId);
  if (note)
    await mutateBook(note.bookId, 'note_save', {
      note: { ...note, text: text.trim(), updatedAt: Date.now() },
      requireExisting: true,
    });
}
export async function deletePostNote(noteId: string): Promise<void> {
  const note = db.notes.get(noteId);
  if (note) await mutateBook(note.bookId, 'note_delete', { id: noteId });
}
export async function setBookPreferredView(
  bookId: string,
  preferredView: BookViewMode
): Promise<void> {
  await mutateBook(bookId, 'view', { value: preferredView });
}
export async function resetBookProgress(bookId: string): Promise<void> {
  await mutateBook(bookId, 'reset');
}
export async function resetBookOriginalProgress(bookId: string): Promise<void> {
  await mutateBook(bookId, 'page_reset');
}
export async function deleteBookCompletely(bookId: string): Promise<void> {
  const key = listeningKey(bookId);
  if (getAccountSession()) await deleteCloudBook(bookId);
  else await deleteGuestBook(bookId);
  saveListeningPoint(key, null);
}

async function mutateBook(
  bookId: string,
  action: string,
  payload: Record<string, unknown> = {}
) {
  return getAccountSession()
    ? mutateCloudBook(bookId, action, payload)
    : mutateGuestBook(bookId, action, payload);
}
