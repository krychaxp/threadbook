'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  CheckCheck,
  MessageSquare,
  Pencil,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Note, Post, ReaderSettings } from '../types/book';
import {
  addPostNote,
  deletePostNote,
  setPostReadStatus,
  togglePostBookmark,
  updatePostNote,
} from '../db/database';
import { useHasCachedQuiz } from '../lib/quizCache';
import type { AudiobookTextRange } from '../lib/localAudiobook';

interface PostCardProps {
  post: Post;
  totalPosts: number;
  notes: Note[];
  bookInitial: string;
  bookColor: string;
  settings: ReaderSettings;
  showChapterHeader: boolean;
  connectToNext: boolean;
  isResumeTarget: boolean;
  isHighlighted: boolean;
  audiobookHighlight?: AudiobookTextRange | null;
  highlightedNoteId: string | null;
  onOpenQuiz?: (post: Post) => void;
  registerPostRef: (index: number, el: HTMLElement | null) => void;
}

export function PostCard({
  post,
  totalPosts,
  notes,
  bookInitial,
  bookColor,
  settings,
  showChapterHeader,
  connectToNext,
  isResumeTarget,
  isHighlighted,
  audiobookHighlight,
  highlightedNoteId,
  onOpenQuiz,
  registerPostRef,
}: PostCardProps) {
  const hasQuiz = useHasCachedQuiz(post.id);
  const [composerOpen, setComposerOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [doubleTapBurst, setDoubleTapBurst] = useState(false);
  const composerId = useId();

  const lastTapTimeRef = useRef<number>(0);
  const noteInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (composerOpen) {
      noteInputRef.current?.focus();
    }
  }, [composerOpen]);

  const fontSizeClass =
    settings.fontSize === 'sm'
      ? 'text-[15px]'
      : settings.fontSize === 'lg'
        ? 'text-[19px]'
        : settings.fontSize === 'xl'
          ? 'text-[21px]'
          : 'text-[17px]';

  const lineSpacingClass =
    settings.lineSpacing === 'compact'
      ? 'leading-snug'
      : settings.lineSpacing === 'relaxed'
        ? 'leading-loose'
        : 'leading-relaxed';

  const cardPaddingClass =
    settings.lineSpacing === 'compact'
      ? 'py-3'
      : settings.lineSpacing === 'relaxed'
        ? 'py-5'
        : 'py-4';

  const triggerReadToggle = async () => {
    const nextRead = !post.isRead;
    try {
      await setPostReadStatus(post.id, nextRead);
    } catch {
      return;
    }
    if (nextRead) {
      setDoubleTapBurst(true);
      window.setTimeout(() => setDoubleTapBurst(false), 680);
    }
  };

  const handleTouchEnd = () => {
    const now = Date.now();
    const delta = now - lastTapTimeRef.current;
    if (delta > 0 && delta < 300) {
      lastTapTimeRef.current = 0;
      void triggerReadToggle();
    } else {
      lastTapTimeRef.current = now;
    }
  };

  const handleSaveNewNote = async () => {
    const trimmed = noteDraft.trim();
    if (!trimmed) return;
    try {
      await addPostNote(post.bookId, post.id, post.index, trimmed);
    } catch {
      return;
    }
    setNoteDraft('');
    setComposerOpen(false);
  };

  const handleSaveEditNote = async (noteId: string) => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    try {
      await updatePostNote(noteId, trimmed);
    } catch {
      return;
    }
    setEditingNoteId(null);
    setEditDraft('');
  };

  const hasThreadBelow =
    (connectToNext && settings.showThreadLines) ||
    notes.length > 0 ||
    composerOpen;

  return (
    <article
      ref={(el) => registerPostRef(post.index, el)}
      tabIndex={-1}
      data-post-id={post.id}
      data-post-index={post.index}
      data-is-read={post.isRead ? 'true' : 'false'}
      className={`border-b border-[var(--reader-border)] px-3 transition-colors sm:px-4 ${cardPaddingClass} ${
        isHighlighted ? 'animate-focus-ring bg-blue-500/5' : ''
      } ${post.isRead ? 'opacity-75 hover:opacity-100' : ''}`}
    >
      {/* Chapter Divider Pill */}
      {showChapterHeader && (
        <div data-reader-chrome className="mb-3 flex items-center gap-2 pt-1">
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--reader-border)] bg-[var(--reader-surface-muted)] px-3 py-1 text-xs font-semibold text-[var(--reader-text)]">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: bookColor }}
            />
            <span className="truncate">{post.chapterTitle}</span>
          </span>
          <div className="h-px flex-1 bg-[var(--reader-border)]" />
        </div>
      )}

      <div className="flex gap-3">
        {/* Left Thread Gutter */}
        <div
          data-reader-chrome
          className="flex w-9 shrink-0 flex-col items-center sm:w-10"
        >
          <div
            className={`relative flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold transition sm:h-10 sm:w-10 ${
              post.isRead
                ? 'bg-emerald-500/15 text-emerald-600 ring-1 ring-emerald-500/30 dark:text-emerald-400'
                : isResumeTarget
                  ? 'text-white ring-2 ring-blue-500 ring-offset-2 ring-offset-[var(--reader-surface)]'
                  : 'text-white'
            }`}
            style={post.isRead ? undefined : { backgroundColor: bookColor }}
          >
            {post.isRead ? (
              <Check className="h-4.5 w-4.5 stroke-[2.5]" />
            ) : (
              <span>{bookInitial}</span>
            )}
          </div>

          {hasThreadBelow && (
            <div className="mt-2 w-0.5 flex-1 rounded-full bg-[var(--reader-border)]" />
          )}
        </div>

        {/* Right Post Body */}
        <div className="min-w-0 flex-1 pb-1">
          {/* Header Row */}
          <div
            data-reader-chrome
            className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"
          >
            <div className="flex min-w-0 items-center gap-1.5 text-xs">
              <span className="font-semibold text-[var(--reader-text)]">
                Post {post.index + 1} z {totalPosts}
              </span>
              <span className="text-[var(--reader-text-muted)]">•</span>
              <span className="truncate text-[var(--reader-text-muted)]">
                {post.chapterTitle}
              </span>
            </div>

            {isResumeTarget && !post.isRead && (
              <span className="inline-flex items-center rounded-full bg-blue-500/12 px-2 py-0.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                Kontynuuj tutaj
              </span>
            )}
          </div>

          {/* Double-tap / double-click readable text body */}
          <div
            data-reader-page
            onDoubleClick={() => void triggerReadToggle()}
            onTouchEnd={handleTouchEnd}
            title="Kliknij dwukrotnie, aby oznaczyć jako przeczytane"
            className="relative mt-2 cursor-pointer select-text"
          >
            {doubleTapBurst && (
              <div
                data-reader-chrome
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div className="animate-pop-check flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/90 text-white shadow-lg">
                  <CheckCheck className="h-6 w-6" />
                </div>
              </div>
            )}

            <div
              className={`space-y-2.5 whitespace-pre-line text-[var(--reader-text)] ${fontSizeClass} ${lineSpacingClass}`}
            >
              {audiobookHighlight ? (
                <>
                  {post.content.slice(0, audiobookHighlight.start)}
                  <mark
                    className="rounded-sm bg-amber-200 text-inherit dark:bg-amber-400/35"
                    data-audiobook-highlight
                  >
                    {post.content.slice(
                      audiobookHighlight.start,
                      audiobookHighlight.end
                    )}
                  </mark>
                  {post.content.slice(audiobookHighlight.end)}
                </>
              ) : (
                post.content
              )}
            </div>
          </div>

          {/* Action Bar */}
          <div
            data-reader-chrome
            className="mt-3 flex flex-wrap items-center gap-1.5 sm:gap-2"
          >
            <button
              type="button"
              onClick={() => void triggerReadToggle()}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                post.isRead
                  ? 'bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400'
                  : 'bg-[var(--reader-surface-muted)] text-[var(--reader-text)] hover:bg-[var(--reader-surface-hover)]'
              }`}
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {post.isRead ? 'Przeczytane' : 'Oznacz przeczytane'}
            </button>

            <button
              type="button"
              onClick={() => void togglePostBookmark(post.id).catch(() => {})}
              aria-pressed={post.bookmarked}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                post.bookmarked
                  ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-400'
                  : 'text-[var(--reader-text-muted)] hover:bg-[var(--reader-surface-muted)] hover:text-[var(--reader-text)]'
              }`}
            >
              <Bookmark
                className={`h-3.5 w-3.5 ${post.bookmarked ? 'fill-current' : ''}`}
              />
              {post.bookmarked ? 'Zapisano' : 'Zapisz'}
            </button>

            <button
              type="button"
              onClick={() => setComposerOpen((prev) => !prev)}
              aria-expanded={composerOpen}
              aria-controls={composerOpen ? composerId : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                composerOpen || notes.length > 0
                  ? 'text-blue-600 hover:bg-blue-500/10 dark:text-blue-400'
                  : 'text-[var(--reader-text-muted)] hover:bg-[var(--reader-surface-muted)] hover:text-[var(--reader-text)]'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Notatka{notes.length > 0 ? ` (${notes.length})` : ''}
            </button>

            <button
              type="button"
              onClick={() => onOpenQuiz?.(post)}
              aria-haspopup="dialog"
              aria-label={
                hasQuiz
                  ? 'Test — zobacz wynik'
                  : 'Test — sprawdź, co zapamiętałeś'
              }
              title={
                hasQuiz
                  ? 'Zobacz wynik testu (AI)'
                  : 'Test — sprawdź, co zapamiętałeś (AI)'
              }
              data-has-quiz={hasQuiz ? 'true' : 'false'}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                hasQuiz
                  ? 'bg-blue-500/12 text-blue-700 hover:bg-blue-500/20 dark:text-blue-400'
                  : 'text-[var(--reader-text-muted)] hover:bg-blue-500/10 hover:text-blue-600'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Test
            </button>
          </div>
        </div>
      </div>

      {/* Micro-notes / Thread Replies */}
      {(notes.length > 0 || composerOpen) && (
        <div data-reader-chrome className="mt-2 space-y-2.5 pl-4 sm:pl-5">
          {notes.map((note) => {
            const isEditing = editingNoteId === note.id;
            return (
              <div
                key={note.id}
                data-note-id={note.id}
                tabIndex={-1}
                className={`flex gap-3 rounded-2xl ${highlightedNoteId === note.id ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-[var(--reader-surface)]' : ''}`}
              >
                <div className="flex w-5 shrink-0 flex-col items-center">
                  <div className="mt-2 h-2.5 w-2.5 rounded-full bg-blue-500/70" />
                </div>

                <div className="min-w-0 flex-1 rounded-2xl border border-[var(--reader-border)] bg-[var(--reader-surface-muted)] p-3 [overflow-wrap:anywhere]">
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        aria-label="Treść edytowanej notatki"
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        rows={2}
                        className="w-full resize-none rounded-xl border border-[var(--reader-border)] bg-[var(--reader-surface)] px-3 py-2 text-sm text-[var(--reader-text)] focus:border-blue-500"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingNoteId(null)}
                          className="rounded-full px-3 py-1 text-xs font-medium text-[var(--reader-text-muted)] hover:bg-[var(--reader-surface-hover)]"
                        >
                          Anuluj
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveEditNote(note.id)}
                          className="rounded-full bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-500"
                        >
                          Zapisz
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                          Twoja notatka •{' '}
                          {new Date(note.updatedAt).toLocaleDateString(
                            'pl-PL',
                            {
                              day: 'numeric',
                              month: 'short',
                            }
                          )}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNoteId(note.id);
                              setEditDraft(note.text);
                            }}
                            aria-label="Edytuj notatkę"
                            className="rounded-lg p-1 text-[var(--reader-text-muted)] hover:bg-[var(--reader-surface-hover)] hover:text-[var(--reader-text)]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void deletePostNote(note.id).catch(() => {})
                            }
                            aria-label="Usuń notatkę"
                            className="rounded-lg p-1 text-[var(--reader-text-muted)] hover:bg-red-500/10 hover:text-red-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="mt-1 text-sm leading-relaxed whitespace-pre-line text-[var(--reader-text)]">
                        {note.text}
                      </p>
                    </>
                  )}
                </div>
              </div>
            );
          })}

          {composerOpen && (
            <div id={composerId} className="flex gap-3">
              <div className="flex w-5 shrink-0 flex-col items-center">
                <div className="mt-3 h-2.5 w-2.5 rounded-full border-2 border-blue-500" />
              </div>

              <div className="flex-1 rounded-2xl border border-blue-500/30 bg-[var(--reader-surface-muted)] p-3">
                <textarea
                  ref={noteInputRef}
                  aria-label="Prywatna notatka do posta"
                  aria-describedby={`${composerId}-shortcut`}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveNewNote();
                    }
                  }}
                  placeholder="Dodaj prywatną notatkę lub refleksję do tego posta..."
                  rows={2}
                  className="w-full resize-none bg-transparent text-sm text-[var(--reader-text)] placeholder:text-[var(--reader-text-muted)]"
                />
                <div className="mt-2 flex items-center justify-between">
                  <span
                    id={`${composerId}-shortcut`}
                    className="text-[11px] text-[var(--reader-text-muted)]"
                  >
                    Ctrl/Cmd + Enter, aby zapisać
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setComposerOpen(false);
                        setNoteDraft('');
                      }}
                      className="rounded-full px-3 py-1 text-xs font-medium text-[var(--reader-text-muted)] hover:bg-[var(--reader-surface-hover)]"
                    >
                      Anuluj
                    </button>
                    <button
                      type="button"
                      disabled={!noteDraft.trim()}
                      onClick={() => void handleSaveNewNote()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-40"
                    >
                      <Send className="h-3 w-3" />
                      Dodaj odpowiedź
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
