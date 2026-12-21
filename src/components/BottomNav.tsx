'use client';

import type { MouseEvent } from 'react';
import Link from 'next/link';
import {
  Bookmark,
  Download,
  House,
  MessageCircle,
  Sparkles,
  UserRound,
} from 'lucide-react';

export interface PdfBottomBarActions {
  pageId: string | null;
  bookmarked: boolean;
  commentsCount: number;
  hasQuiz: boolean;
  disabled: boolean;
  onOpenComments: () => void;
  onToggleBookmark: () => void;
  onOpenQuiz: () => void;
}

interface BottomNavProps {
  isLibrary: boolean;
  isProfile: boolean;
  isPdfReader?: boolean;
  addBookOpen: boolean;
  hasActiveFilters: boolean;
  pdfActions?: PdfBottomBarActions | null;
  canInstallApp?: boolean;
  isInstallingApp?: boolean;
  installUsesDialog?: boolean;
  onHome: () => void;
  onOpenProfile: () => void;
  onInstallApp?: () => void;
}

export function BottomNav({
  isLibrary,
  isProfile,
  isPdfReader = false,
  addBookOpen,
  hasActiveFilters,
  pdfActions = null,
  canInstallApp = false,
  isInstallingApp = false,
  installUsesDialog = false,
  onHome,
  onOpenProfile,
  onInstallApp,
}: BottomNavProps) {
  const followLink = (
    event: MouseEvent<HTMLAnchorElement>,
    action: () => void
  ) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    action();
  };

  if (isPdfReader) {
    const actionsDisabled = !pdfActions || pdfActions.disabled;
    const bookmarked = Boolean(
      pdfActions && !actionsDisabled && pdfActions.bookmarked
    );
    const commentsCount =
      pdfActions && !actionsDisabled ? pdfActions.commentsCount : 0;
    const hasQuiz = Boolean(
      pdfActions && !actionsDisabled && pdfActions.hasQuiz
    );

    return (
      <nav
        data-reader-chrome
        aria-label="Nawigacja główna"
        className="bottom-nav fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-white"
      >
        <div className="mx-auto grid min-h-16 max-w-2xl grid-cols-5 items-center gap-0.5 px-1.5">
          <Link
            href="/#library"
            prefetch={false}
            onClick={(event) => followLink(event, onHome)}
            aria-label="Główna"
            title="Biblioteka"
            className="nav-item flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-white"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full">
              <House aria-hidden="true" className="h-5 w-5" />
            </span>
            <span className="max-w-full truncate text-[11px] leading-tight">
              Główna
            </span>
          </Link>

          <button
            type="button"
            disabled={actionsDisabled}
            onClick={() => pdfActions?.onOpenQuiz()}
            aria-label={
              hasQuiz
                ? 'Test — zobacz wynik ze strony'
                : 'Test — sprawdź, co zapamiętałeś ze strony'
            }
            title={
              hasQuiz
                ? 'Zobacz wynik testu ze strony'
                : 'Test — sprawdź, co zapamiętałeś ze strony'
            }
            data-has-quiz={hasQuiz ? 'true' : 'false'}
            className={`nav-item flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 transition disabled:pointer-events-none disabled:opacity-35 motion-safe:active:scale-90 ${
              hasQuiz
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-blue-400'
            }`}
          >
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                hasQuiz
                  ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/25'
                  : ''
              }`}
            >
              <Sparkles aria-hidden="true" className="h-5 w-5" />
            </span>
            <span
              className={`max-w-full truncate text-[11px] leading-tight ${hasQuiz ? 'font-medium' : ''}`}
            >
              Test
            </span>
          </button>

          <button
            type="button"
            disabled={actionsDisabled}
            onClick={() => pdfActions?.onOpenComments()}
            aria-label={
              commentsCount > 0
                ? `Komentarze do strony (${commentsCount})`
                : 'Dodaj komentarz do strony'
            }
            title="Komentarze"
            className={`nav-item flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 transition disabled:pointer-events-none disabled:opacity-35 motion-safe:active:scale-90 ${
              commentsCount > 0
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-blue-600 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-blue-400'
            }`}
          >
            <span
              className={`relative flex h-8 w-8 items-center justify-center rounded-full transition ${
                commentsCount > 0 ? 'bg-blue-600/15 dark:bg-blue-500/20' : ''
              }`}
            >
              <MessageCircle aria-hidden="true" className="h-5 w-5" />
              {commentsCount > 0 && (
                <span className="absolute -top-0.5 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] leading-none font-bold text-white ring-2 ring-white dark:ring-zinc-950">
                  {commentsCount}
                </span>
              )}
            </span>
            <span
              className={`max-w-full truncate text-[11px] leading-tight ${commentsCount > 0 ? 'font-medium' : ''}`}
            >
              Komentarze
            </span>
          </button>

          <button
            type="button"
            disabled={actionsDisabled}
            onClick={() => pdfActions?.onToggleBookmark()}
            aria-pressed={bookmarked}
            aria-label={bookmarked ? 'Usuń zakładkę strony' : 'Zapisz stronę'}
            title={bookmarked ? 'Zapisana' : 'Zapisz'}
            className={`nav-item flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 transition disabled:pointer-events-none disabled:opacity-35 motion-safe:active:scale-90 ${
              bookmarked
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-zinc-600 hover:bg-zinc-100 hover:text-amber-600 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-amber-400'
            }`}
          >
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                bookmarked ? 'bg-amber-500/18 dark:bg-amber-500/20' : ''
              }`}
            >
              <Bookmark
                aria-hidden="true"
                className={`h-5 w-5 ${bookmarked ? 'fill-current' : ''}`}
              />
            </span>
            <span
              className={`max-w-full truncate text-[11px] leading-tight ${bookmarked ? 'font-medium' : ''}`}
            >
              {bookmarked ? 'Zapisana' : 'Zapisz'}
            </span>
          </button>

          <Link
            href="/profile"
            prefetch={false}
            onClick={(event) => followLink(event, onOpenProfile)}
            aria-label="Profil, ustawienia i filtry"
            title="Profil i ustawienia"
            className="nav-item flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-white"
          >
            <span className="relative flex h-8 w-8 items-center justify-center rounded-full">
              <UserRound aria-hidden="true" className="h-5 w-5" />
              {hasActiveFilters && (
                <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[#fe2c55]" />
              )}
            </span>
            <span className="max-w-full truncate text-[11px] leading-tight">
              Profil
            </span>
            {hasActiveFilters && (
              <span className="sr-only">Filtry aktywne</span>
            )}
          </Link>
        </div>
      </nav>
    );
  }

  const showInstallButton = Boolean(canInstallApp && onInstallApp);

  return (
    <nav
      data-reader-chrome
      aria-label="Nawigacja główna"
      className="bottom-nav fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-white"
    >
      <div
        className={`mx-auto grid min-h-16 max-w-2xl items-center ${
          showInstallButton ? 'grid-cols-3' : 'grid-cols-2'
        }`}
      >
        <Link
          href="/#library"
          prefetch={false}
          onClick={(event) => followLink(event, onHome)}
          aria-current={
            isLibrary && !isProfile && !addBookOpen ? 'page' : undefined
          }
          className="nav-item flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg text-zinc-500 aria-[current=page]:font-bold aria-[current=page]:text-zinc-950 dark:text-zinc-400 dark:aria-[current=page]:text-white"
        >
          <House
            aria-hidden="true"
            className={`h-6 w-6 ${isLibrary && !isProfile && !addBookOpen ? 'fill-current' : ''}`}
          />
          <span className="text-[11px]">Główna</span>
        </Link>
        {showInstallButton && (
          <button
            type="button"
            onClick={onInstallApp}
            aria-label="Pobierz aplikację"
            aria-disabled={isInstallingApp || undefined}
            aria-haspopup={installUsesDialog ? 'dialog' : undefined}
            title="Zainstaluj aplikację"
            className="nav-item flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg text-zinc-500 transition hover:text-zinc-950 aria-[disabled=true]:opacity-50 dark:text-zinc-400 dark:hover:text-white"
          >
            <Download aria-hidden="true" className="h-6 w-6" />
            <span className="text-[11px]">Pobierz</span>
          </button>
        )}
        <Link
          href="/profile"
          prefetch={false}
          onClick={(event) => followLink(event, onOpenProfile)}
          aria-label="Profil, ustawienia i filtry"
          aria-current={isProfile ? 'page' : undefined}
          className={`nav-item flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg ${isProfile ? 'font-bold text-zinc-950 dark:text-white' : 'text-zinc-500 dark:text-zinc-400'}`}
        >
          <span className="relative">
            <UserRound
              aria-hidden="true"
              className="h-6 w-6"
              strokeWidth={isProfile ? 3 : 2}
            />
            {hasActiveFilters && (
              <span className="absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-[#fe2c55]" />
            )}
          </span>
          <span className="text-[11px]">Profil</span>
          {hasActiveFilters && <span className="sr-only">Filtry aktywne</span>}
        </Link>
      </div>
    </nav>
  );
}
