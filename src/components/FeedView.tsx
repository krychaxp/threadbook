'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import dynamic from 'next/dynamic';
import { useSessionQuery } from '../db/sessionStore';
import { Bookmark, CheckCircle2, RotateCcw, Sparkles } from 'lucide-react';
import { db, resetBookProgress, setPostReadStatus } from '../db/database';
import { getBookResumePosition, recordBookPosition } from '../db/resumeCache';
import type { AudiobookChunk } from '../lib/localAudiobook';
import type {
  Book,
  FeedFilter,
  Note,
  Post,
  ReaderSettings,
} from '../types/book';
import { PostCard } from './PostCard';
import { LocalAudiobook } from './LocalAudiobook';
import { BookNavigation } from './BookNavigation';
import { ReadingProgressBar } from './ReadingProgressBar';

const PageQuizModal = dynamic(
  () => import('./PageQuizModal').then((m) => m.PageQuizModal),
  { ssr: false }
);

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface FeedViewProps {
  book: Book;
  settings: ReaderSettings;
  filter: FeedFilter;
  onChangeFilter: (filter: FeedFilter) => void;
}

const VIEWPORT_TOP_OFFSET_PX = 12;

export function FeedView({
  book,
  settings,
  filter,
  onChangeFilter: setFilter,
}: FeedViewProps) {
  const [pendingNavigation, setPendingNavigation] = useState<{
    number: number;
    noteId?: string;
  } | null>(null);
  const [highlightedNoteId, setHighlightedNoteId] = useState<string | null>(
    null
  );
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
  const [quizPost, setQuizPost] = useState<Post | null>(null);
  const [audiobookHighlight, setAudiobookHighlight] =
    useState<AudiobookChunk | null>(null);

  const posts = useSessionQuery(
    () => db.posts.where('bookId').equals(book.id).sortBy('index'),
    [book.id]
  );

  const notes = useSessionQuery(
    () => db.notes.where('bookId').equals(book.id).sortBy('createdAt'),
    [book.id]
  );

  const postElementsRef = useRef<Map<number, HTMLElement>>(new Map());
  const autoResumedBookRef = useRef<string | null>(null);

  const registerPostRef = useCallback(
    (index: number, el: HTMLElement | null) => {
      if (el) {
        postElementsRef.current.set(index, el);
      } else {
        postElementsRef.current.delete(index);
      }
    },
    []
  );

  const notesByPostId = useMemo(() => {
    const map = new Map<string, Note[]>();
    if (!notes) return map;
    for (const n of notes) {
      const list = map.get(n.postId);
      if (list) {
        list.push(n);
      } else {
        map.set(n.postId, [n]);
      }
    }
    return map;
  }, [notes]);

  const firstUnreadPost = useMemo(
    () => posts?.find((p) => !p.isRead) ?? null,
    [posts]
  );

  const unreadCount = useMemo(
    () => (posts ? posts.filter((p) => !p.isRead).length : 0),
    [posts]
  );

  const visiblePosts: Post[] = useMemo(() => {
    if (!posts) return [];
    if (filter === 'all') return posts;
    if (filter === 'bookmarked') return posts.filter((p) => p.bookmarked);
    return posts.filter((p) => !p.isRead);
  }, [posts, filter]);

  const scrollToPostIndex = useCallback(
    (targetIndex: number, highlight = true) => {
      const el = postElementsRef.current.get(targetIndex);
      if (!el) return false;

      const top =
        el.getBoundingClientRect().top +
        window.scrollY -
        VIEWPORT_TOP_OFFSET_PX;
      window.scrollTo({
        top: Math.max(0, top),
        behavior: 'instant',
      });

      if (highlight) {
        setHighlightedIndex(targetIndex);
        window.setTimeout(() => {
          setHighlightedIndex((curr) => (curr === targetIndex ? null : curr));
        }, 2200);
      }
      return true;
    },
    []
  );

  const findCurrentVisiblePostIndex = useCallback((): number | null => {
    if (visiblePosts.length === 0) return null;
    const anchorY = 64;
    let currentIdx: number | null = null;
    let sawConnected = false;
    for (const post of visiblePosts) {
      const el = postElementsRef.current.get(post.index);
      if (!el || !el.isConnected) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0 && rect.width <= 0) continue;
      sawConnected = true;
      if (currentIdx === null) currentIdx = post.index;
      if (rect.top <= anchorY) {
        currentIdx = post.index;
      } else {
        break;
      }
    }
    return sawConnected ? currentIdx : null;
  }, [visiblePosts]);

  // Auto-resume synchronously before paint to exact saved post (or first unread)
  useIsomorphicLayoutEffect(() => {
    if (!posts || posts.length === 0 || visiblePosts.length === 0) return;
    if (autoResumedBookRef.current === book.id) return;

    const savedPostIndex = getBookResumePosition(book.id)?.postIndex;
    const targetIndex =
      savedPostIndex !== undefined &&
      visiblePosts.some((p) => p.index === savedPostIndex)
        ? savedPostIndex
        : (visiblePosts.find((p) => !p.isRead)?.index ??
          visiblePosts[0]?.index ??
          0);

    const el = postElementsRef.current.get(targetIndex);
    if (!el) return;

    autoResumedBookRef.current = book.id;
    if (targetIndex > 0) {
      scrollToPostIndex(targetIndex, false);
    }
  }, [book.id, posts, visiblePosts, scrollToPostIndex]);

  const audiobookPosition = audiobookHighlight?.position;
  useIsomorphicLayoutEffect(() => {
    if (audiobookPosition === undefined) return;
    if (filter !== 'all') {
      setFilter('all');
      return;
    }
    scrollToPostIndex(audiobookPosition - 1, false);
  }, [audiobookPosition, filter, setFilter, scrollToPostIndex]);

  useEffect(() => {
    if (filter !== 'all') return;
    let timer: number | null = null;
    const saveVisiblePosition = () => {
      if (autoResumedBookRef.current !== book.id || filter !== 'all') return;
      const idx = findCurrentVisiblePostIndex();
      if (idx !== null) {
        recordBookPosition(book.id, { postIndex: idx });
      }
    };
    const onScroll = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        saveVisiblePosition();
      }, 150);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') saveVisiblePosition();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', saveVisiblePosition);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      saveVisiblePosition();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', saveVisiblePosition);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [book.id, filter, findCurrentVisiblePostIndex]);

  useEffect(() => {
    if (!pendingNavigation) return;
    const frame = requestAnimationFrame(() => {
      const index = pendingNavigation.number - 1;
      if (!scrollToPostIndex(index)) return;
      recordBookPosition(book.id, { postIndex: index });
      const post = postElementsRef.current.get(index);
      const note = pendingNavigation.noteId
        ? post?.querySelector<HTMLElement>(
            `[data-note-id="${CSS.escape(pendingNavigation.noteId)}"]`
          )
        : null;
      if (note) {
        setHighlightedNoteId(pendingNavigation.noteId ?? null);
        window.scrollTo({
          top: Math.max(
            0,
            note.getBoundingClientRect().top + window.scrollY - 16
          ),
          behavior: 'instant',
        });
      }
      (note ?? post)?.focus({ preventScroll: true });
      setPendingNavigation(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [book.id, pendingNavigation, visiblePosts, scrollToPostIndex]);

  const handleNavigate = (
    number: number,
    noteId?: string,
    nextFilter?: FeedFilter
  ) => {
    if (!posts?.some((post) => post.index === number - 1)) return;
    if (nextFilter) handleFilterChange(nextFilter);
    else if (!visiblePosts.some((post) => post.index === number - 1))
      handleFilterChange('all');
    setHighlightedNoteId(null);
    setPendingNavigation({ number, noteId });
  };

  const handleFilterChange = (nextFilter: FeedFilter) => {
    setFilter(nextFilter);
  };

  const handleResetBookProgress = async () => {
    try {
      await resetBookProgress(book.id);
    } catch {
      return;
    }
    recordBookPosition(book.id, { postIndex: 0 });
    window.scrollTo({ top: 0 });
  };

  const bookInitial = book.title.slice(0, 1).toUpperCase();

  return (
    <div className="min-h-[calc(100dvh-var(--bottom-nav-height))] w-full transition-colors">
      <main className="mx-auto w-full max-w-2xl pb-20">
        <ReadingProgressBar
          items={posts ?? []}
          className="reader-header sticky top-[env(safe-area-inset-top,0px)] z-30"
        />
        <BookNavigation
          title={book.title}
          mode="text"
          items={posts ?? []}
          audiobook={
            <LocalAudiobook
              key={book.id}
              bookId={book.id}
              title={book.title}
              unit="Fragment"
              total={posts?.length ?? 0}
              getPosition={() => {
                const index = findCurrentVisiblePostIndex();
                return index === null ? null : index + 1;
              }}
              readText={(position) => posts?.[position - 1]?.content ?? ''}
              onHighlight={setAudiobookHighlight}
              onPositionComplete={(position) => {
                const post = posts?.[position - 1];
                if (post && !db.posts.get(post.id)?.isRead) {
                  return setPostReadStatus(post.id, true);
                }
              }}
            />
          }
          notes={notes ?? []}
          onNavigate={handleNavigate}
          onShowBookmarks={() => {
            const first = posts?.find((post) => post.bookmarked);
            if (!first) return;
            handleNavigate(first.index + 1, undefined, 'bookmarked');
          }}
        />
        {/* Loading state */}
        {!posts || (book.totalPosts > 0 && posts.length === 0) ? (
          <div className="space-y-4 px-4 py-6">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-28 rounded-2xl bg-[var(--reader-surface-muted)] motion-safe:animate-pulse"
              />
            ))}
          </div>
        ) : visiblePosts.length === 0 ? (
          <div className="mx-3 mt-6 rounded-3xl border border-[var(--reader-border)] bg-[var(--reader-surface-muted)] p-8 text-center sm:mx-4">
            {filter === 'bookmarked' ? (
              <>
                <Bookmark className="mx-auto mb-3 h-8 w-8 text-[var(--reader-text-muted)]" />
                <h3 className="text-base font-semibold text-[var(--reader-text)]">
                  Brak zapisanych zakładek
                </h3>
                <p className="mt-1 text-sm text-[var(--reader-text-muted)]">
                  Kliknij ikonę „Zapisz” na dowolnym poście, aby zachować ważny
                  cytat lub fragment.
                </p>
              </>
            ) : (
              <>
                <CheckCircle2 className="mx-auto mb-3 h-8 w-8 text-emerald-500" />
                <h3 className="text-base font-semibold text-[var(--reader-text)]">
                  Wszystkie posty przeczytane!
                </h3>
                <p className="mt-1 text-sm text-[var(--reader-text-muted)]">
                  Świetna robota — dotarłeś do końca tej książki.
                </p>
                <button
                  type="button"
                  onClick={() => handleFilterChange('all')}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--reader-text)] px-4 py-2 text-xs font-semibold text-[var(--reader-surface)]"
                >
                  Pokaż wszystkie posty
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="border-x border-[var(--reader-border)] bg-[var(--reader-surface)]">
            {visiblePosts.map((post, idx) => {
              const prevPost = idx > 0 ? visiblePosts[idx - 1] : null;
              const nextPost =
                idx + 1 < visiblePosts.length ? visiblePosts[idx + 1] : null;

              const showChapterHeader =
                !prevPost ||
                prevPost.chapterIndex !== post.chapterIndex ||
                prevPost.chapterTitle !== post.chapterTitle;

              const connectToNext =
                Boolean(nextPost) &&
                nextPost!.chapterIndex === post.chapterIndex &&
                nextPost!.chapterTitle === post.chapterTitle;

              const isResumeTarget = firstUnreadPost?.id === post.id;

              return (
                <PostCard
                  key={post.id}
                  post={post}
                  totalPosts={posts.length}
                  notes={notesByPostId.get(post.id) ?? []}
                  bookInitial={bookInitial}
                  bookColor={book.coverColor}
                  settings={settings}
                  showChapterHeader={showChapterHeader}
                  connectToNext={connectToNext}
                  isResumeTarget={isResumeTarget}
                  isHighlighted={highlightedIndex === post.index}
                  audiobookHighlight={
                    audiobookHighlight?.position === post.index + 1
                      ? audiobookHighlight
                      : null
                  }
                  highlightedNoteId={highlightedNoteId}
                  onOpenQuiz={(selected) => setQuizPost(selected)}
                  registerPostRef={registerPostRef}
                />
              );
            })}

            {/* Book End Banner */}
            {filter === 'all' && posts.length > 0 && unreadCount === 0 && (
              <div className="p-8 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h3 className="text-base font-bold text-[var(--reader-text)]">
                  Książka ukończona!
                </h3>
                <p className="mt-1 text-sm text-[var(--reader-text-muted)]">
                  Przeczytałeś wszystkie {posts.length} postów z „{book.title}”.
                </p>
                <button
                  type="button"
                  onClick={() => void handleResetBookProgress()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[var(--reader-border)] px-4 py-2 text-xs font-medium text-[var(--reader-text)] transition hover:bg-[var(--reader-surface-muted)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Oznacz wszystko jako nieprzeczytane
                </button>
              </div>
            )}
          </div>
        )}

        {quizPost && (
          <PageQuizModal
            key={`quiz:${quizPost.id}`}
            targetId={quizPost.id}
            title={`Post ${quizPost.index + 1}`}
            unitLabel="postu"
            bookTitle={book.title}
            chapterTitle={quizPost.chapterTitle}
            currentPageNumber={quizPost.index + 1}
            loadTextContext={async () => {
              const prevPost = posts.find(
                (p) => p.index === quizPost.index - 1
              );
              const nextPost = posts.find(
                (p) => p.index === quizPost.index + 1
              );
              return {
                ...(prevPost?.content
                  ? { previousText: prevPost.content }
                  : {}),
                currentText: quizPost.content,
                ...(nextPost?.content ? { nextText: nextPost.content } : {}),
              };
            }}
            onClose={() => setQuizPost(null)}
          />
        )}
      </main>
    </div>
  );
}
