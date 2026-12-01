'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Modal } from './Modal';
import { useAuth } from './AuthProvider';
import { MessageCircle, Pencil, Send, Trash2, X } from 'lucide-react';
import type { Note, OriginalPage } from '../types/book';
import { addPostNote, deletePostNote, updatePostNote } from '../db/database';

interface PageCommentsModalProps {
  page: OriginalPage;
  highlightedNoteId: string | null;
  notes: Note[];
  onClose: () => void;
}

export function PageCommentsModal({
  page,
  notes,
  highlightedNoteId,
  onClose,
}: PageCommentsModalProps) {
  const { user } = useAuth();
  const [draft, setDraft] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!highlightedNoteId) return;
    const frame = requestAnimationFrame(() => {
      const note = listRef.current?.querySelector<HTMLElement>(
        `[data-note-id="${CSS.escape(highlightedNoteId)}"]`
      );
      note?.scrollIntoView({ block: 'center', behavior: 'instant' });
      note?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [highlightedNoteId, notes]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    try {
      await addPostNote(page.bookId, page.id, -page.pageNumber, trimmed);
    } catch {
      return;
    }
    setDraft('');
  };

  const handleSaveEdit = async (noteId: string) => {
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

  return (
    <Modal
      open
      onClose={onClose}
      label={`Komentarze do strony ${page.pageNumber}`}
      labelledBy={id}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
        <div className="flex items-center gap-2">
          <MessageCircle className="h-4.5 w-4.5 text-blue-500" />
          <div>
            <h2
              id={id}
              className="text-sm font-bold text-zinc-900 dark:text-zinc-100"
            >
              Komentarze — Strona {page.pageNumber}
            </h2>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {notes.length === 0
                ? 'Brak notatek do tej strony'
                : `Zapisane notatki: ${notes.length}`}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij komentarze"
          className="flex h-12 w-12 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>

      {/* Comments List */}
      <div ref={listRef} className="space-y-2.5 py-4">
        {notes.length === 0 ? (
          <div className="py-8 text-center">
            <MessageCircle className="mx-auto mb-2 h-8 w-8 text-zinc-300 dark:text-zinc-700" />
            <p className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
              Dodaj pierwszy komentarz do tej strony
            </p>
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
              {user
                ? 'Twoje notatki są zapisywane na koncie w chmurze.'
                : 'Twoje notatki są zapisywane na tym urządzeniu.'}
            </p>
          </div>
        ) : (
          notes.map((note) => {
            const isEditing = editingNoteId === note.id;
            return (
              <div
                key={note.id}
                data-note-id={note.id}
                tabIndex={-1}
                className={`rounded-2xl border bg-zinc-50 p-3 dark:bg-zinc-950/70 ${highlightedNoteId === note.id ? 'border-blue-500 ring-2 ring-blue-500' : 'border-zinc-200 dark:border-zinc-800'}`}
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <textarea
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      rows={3}
                      aria-label="Edytuj komentarz"
                      className="w-full resize-none rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(null);
                          setEditDraft('');
                        }}
                        className="rounded-full px-3 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"
                      >
                        Anuluj
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit(note.id)}
                        className="rounded-full bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-500"
                      >
                        Zapisz
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-line text-zinc-800 dark:text-zinc-200">
                      {note.text}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-600 dark:text-zinc-400">
                      <span>
                        {new Date(note.createdAt).toLocaleString('pl-PL', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(note.id);
                            setEditDraft(note.text);
                          }}
                          aria-label="Edytuj komentarz"
                          className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void deletePostNote(note.id).catch(() => {})
                          }
                          aria-label="Usuń komentarz"
                          className="rounded-lg p-1 text-zinc-400 transition hover:bg-red-500/10 hover:text-red-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => void handleAdd(e)}
        className="flex shrink-0 items-end gap-2 border-t border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void handleAdd(e);
            }
          }}
          rows={2}
          aria-label="Nowy komentarz do strony"
          placeholder="Napisz notatkę lub komentarz do tej strony..."
          className="min-h-10 flex-1 resize-none rounded-2xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          aria-label="Dodaj komentarz"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white shadow-sm transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </Modal>
  );
}
