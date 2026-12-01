'use client';

import { useId, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertCircle,
  BookOpen,
  Bug,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Code2,
  ExternalLink,
  HardDrive,
  Loader2,
  LogOut,
  RefreshCw,
  UserRound,
  WifiOff,
} from 'lucide-react';
import type { CloudSyncStatus } from '../lib/cloudSync';
import { formatMegabytes, type StorageQuotaStats } from '../lib/limits';
import {
  GITHUB_ISSUES_URL,
  GITHUB_NEW_ISSUE_URL,
  GITHUB_REPO_URL,
} from '../lib/links';
import { GitHubIcon } from './GitHubIcon';
import type {
  Book,
  BookViewMode,
  FontSizeOption,
  LineSpacingOption,
  PdfPageColors,
  PdfScrollDirection,
  ReaderSettings,
  ReaderTheme,
} from '../types/book';

export interface ProfileAuthProps {
  user: User | null;
  loading: boolean;
  actionPending: boolean;
  isConfigured: boolean;
  onSignInWithGoogle: () => void | Promise<void>;
  onSignOut: () => void | Promise<void>;
}

interface ProfileViewProps {
  settings: ReaderSettings;
  activeBook: Book | null;
  activeView: BookViewMode;
  isOffline: boolean;
  quota?: StorageQuotaStats;
  cloudSyncStatus?: CloudSyncStatus;
  onTriggerCloudSync?: () => void | Promise<void>;
  auth?: ProfileAuthProps;
  children: ReactNode;
  onUpdate: (patch: Partial<Omit<ReaderSettings, 'id'>>) => void;
}

const THEME_OPTIONS: Array<{ value: ReaderTheme; label: string }> = [
  { value: 'light', label: 'Jasny' },
  { value: 'dark', label: 'Ciemny' },
];

const PDF_PAGE_COLOR_OPTIONS: Array<{ value: PdfPageColors; label: string }> = [
  { value: 'original', label: 'taki jaki jest' },
  { value: 'inverted', label: 'przeciwne kolory' },
];

const PDF_SCROLL_OPTIONS: Array<{ value: PdfScrollDirection; label: string }> =
  [
    { value: 'vertical', label: 'Góra / dół' },
    { value: 'horizontal', label: 'Lewo / prawo' },
  ];

const FONT_OPTIONS: Array<{
  value: FontSizeOption;
  label: string;
  sample: string;
}> = [
  { value: 'sm', label: 'Mały', sample: '15px' },
  { value: 'md', label: 'Średni', sample: '17px' },
  { value: 'lg', label: 'Duży', sample: '19px' },
  { value: 'xl', label: 'XL', sample: '21px' },
];

const SPACING_OPTIONS: Array<{ value: LineSpacingOption; label: string }> = [
  { value: 'compact', label: 'Zwarty' },
  { value: 'normal', label: 'Standardowy' },
  { value: 'relaxed', label: 'Luźny' },
];

const SELECT_CLASS_NAME =
  'settings-select min-h-12 w-full cursor-pointer rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 pr-10 font-medium text-zinc-900 transition hover:bg-zinc-50 disabled:cursor-not-allowed dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800/80';

function GoogleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function getDisplayName(user: User): string {
  const metadata = user.user_metadata as Record<string, unknown> | undefined;
  const fullName = metadata?.full_name;
  if (typeof fullName === 'string' && fullName.trim()) return fullName.trim();
  const name = metadata?.name;
  if (typeof name === 'string' && name.trim()) return name.trim();
  return user.email?.split('@')[0] || 'Konto Google';
}

function getAvatarUrl(user: User): string | null {
  const metadata = user.user_metadata as Record<string, unknown> | undefined;
  const avatarUrl = metadata?.avatar_url;
  if (typeof avatarUrl === 'string' && avatarUrl.trim()) return avatarUrl;
  const picture = metadata?.picture;
  if (typeof picture === 'string' && picture.trim()) return picture;
  return null;
}

export function ProfileView({
  settings,
  activeBook,
  activeView,
  isOffline,
  quota,
  cloudSyncStatus,
  onTriggerCloudSync,
  auth,
  children,
  onUpdate,
}: ProfileViewProps) {
  const [brokenAvatarUrl, setBrokenAvatarUrl] = useState<string | null>(null);
  const themeSelectId = useId();
  const pdfPageColorsSelectId = useId();
  const pdfPageColorsHintId = useId();
  const pdfScrollSelectId = useId();
  const pdfScrollHintId = useId();
  const fontSizeSelectId = useId();
  const lineSpacingSelectId = useId();

  const previewSizeClass =
    settings.fontSize === 'sm'
      ? 'text-[15px]'
      : settings.fontSize === 'lg'
        ? 'text-[19px]'
        : settings.fontSize === 'xl'
          ? 'text-[21px]'
          : 'text-[17px]';

  const previewLeadingClass =
    settings.lineSpacing === 'compact'
      ? 'leading-snug'
      : settings.lineSpacing === 'relaxed'
        ? 'leading-loose'
        : 'leading-relaxed';

  const user = auth?.user ?? null;
  const rawAvatarUrl = user ? getAvatarUrl(user) : null;
  const avatarUrl =
    rawAvatarUrl && rawAvatarUrl !== brokenAvatarUrl ? rawAvatarUrl : null;
  const displayName = user ? getDisplayName(user) : null;

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-8">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h1
            tabIndex={-1}
            className="text-2xl font-bold tracking-tight text-zinc-900 outline-none dark:text-zinc-100"
          >
            Profil
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Ustawienia i filtry w jednym miejscu
          </p>
        </div>
      </div>

      <div className="space-y-5">
        <section className="rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setBrokenAvatarUrl(avatarUrl)}
                  className="h-11 w-11 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800">
                  <UserRound aria-hidden="true" className="h-6 w-6" />
                </span>
              )}
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold">
                  {user ? displayName : 'Twoja przestrzeń do czytania'}
                </h2>
                <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                  {user
                    ? (user.email ??
                      'Zalogowano przez Google — synchronizacja w chmurze')
                    : 'Tryb lokalny — książki i postęp zapisują się na tym urządzeniu'}
                </p>
              </div>
            </div>

            {user && auth && (
              <button
                type="button"
                disabled={auth.actionPending}
                onClick={() => void auth.onSignOut()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                {auth.actionPending ? (
                  <Loader2
                    aria-hidden="true"
                    className="h-3.5 w-3.5 motion-safe:animate-spin"
                  />
                ) : (
                  <LogOut aria-hidden="true" className="h-3.5 w-3.5" />
                )}
                Wyloguj się
              </button>
            )}
          </div>

          {/* Storage & Book Limit Progress Bar (50 MB / 5 books) */}
          {quota && (
            <div className="mt-4 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                  <HardDrive
                    aria-hidden="true"
                    className="h-3.5 w-3.5 text-zinc-400"
                  />
                  Przestrzeń na książki: {formatMegabytes(quota.usedBytes)} /{' '}
                  {formatMegabytes(quota.maxBytes, 0)}
                </span>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    quota.isBookLimitReached
                      ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                      : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                  }`}
                >
                  Książki: {quota.bookCount} / {quota.maxBooks}
                </span>
              </div>

              <progress
                aria-label="Wykorzystanie przestrzeni na książki"
                value={quota.usagePercent}
                max={100}
                className="mt-2 h-2 w-full overflow-hidden rounded-full accent-blue-500"
              />

              <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>
                  Wolne: {formatMegabytes(quota.remainingBytes)} • Pozostało{' '}
                  {quota.remainingBooks}{' '}
                  {quota.remainingBooks === 1
                    ? 'miejsce'
                    : quota.remainingBooks >= 2 && quota.remainingBooks <= 4
                      ? 'miejsca'
                      : 'miejsc'}
                </span>
                <span>{quota.usagePercent}%</span>
              </div>
            </div>
          )}

          {/* Cloud Sync Status & Manual Trigger for Signed-in User */}
          {user && cloudSyncStatus && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-50 px-3 py-2 text-xs dark:bg-zinc-900/70">
              <div className="flex min-w-0 items-center gap-2 text-zinc-600 dark:text-zinc-300">
                {cloudSyncStatus.state === 'syncing' ? (
                  <>
                    <Loader2
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-blue-500 motion-safe:animate-spin"
                    />
                    <span className="truncate">
                      {cloudSyncStatus.message ||
                        'Synchronizowanie z chmurą...'}
                    </span>
                  </>
                ) : cloudSyncStatus.state === 'error' ? (
                  <>
                    <AlertCircle
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-red-500"
                    />
                    <span className="truncate text-red-600 dark:text-red-400">
                      {cloudSyncStatus.error || 'Błąd synchronizacji z chmurą'}
                    </span>
                  </>
                ) : cloudSyncStatus.state === 'synced' &&
                  cloudSyncStatus.lastSyncedAt ? (
                  <>
                    <CheckCircle2
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-emerald-500"
                    />
                    <span className="truncate">
                      Zsynchronizowano z chmurą (
                      {new Date(
                        cloudSyncStatus.lastSyncedAt
                      ).toLocaleTimeString('pl-PL', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      )
                    </span>
                  </>
                ) : (
                  <>
                    <Cloud
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-zinc-400"
                    />
                    <span className="truncate">
                      Automatyczna synchronizacja w chmurze aktywna
                    </span>
                  </>
                )}
              </div>

              {onTriggerCloudSync && (
                <button
                  type="button"
                  disabled={isOffline || cloudSyncStatus.state === 'syncing'}
                  onClick={() => void onTriggerCloudSync()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <RefreshCw
                    aria-hidden="true"
                    className={`h-3 w-3 ${
                      cloudSyncStatus.state === 'syncing'
                        ? 'motion-safe:animate-spin'
                        : ''
                    }`}
                  />
                  Synchronizuj
                </button>
              )}
            </div>
          )}

          {auth && !user && (
            <div className="mt-4 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              {auth.loading ? (
                <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <Loader2
                    aria-hidden="true"
                    className="h-4 w-4 motion-safe:animate-spin"
                  />
                  Sprawdzanie sesji...
                </div>
              ) : auth.isConfigured ? (
                <div className="space-y-2">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Zaloguj się, aby otworzyć bibliotekę konta i czytać na
                    innych urządzeniach. Lokalna biblioteka pozostanie na tym
                    urządzeniu.
                  </p>
                  <button
                    type="button"
                    disabled={isOffline || auth.actionPending}
                    onClick={() => void auth.onSignInWithGoogle()}
                    className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-semibold text-zinc-900 shadow-xs transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-55 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                  >
                    {auth.actionPending ? (
                      <Loader2
                        aria-hidden="true"
                        className="h-4 w-4 motion-safe:animate-spin"
                      />
                    ) : (
                      <GoogleIcon />
                    )}
                    {auth.actionPending
                      ? 'Przekierowywanie do Google...'
                      : 'Zaloguj się przez Google'}
                  </button>
                  {isOffline && (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Logowanie przez Google wymaga połączenia z internetem.
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Logowanie nie jest skonfigurowane w tym środowisku.
                </p>
              )}
            </div>
          )}

          {isOffline && (
            <output className="mt-3 flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400">
              <WifiOff aria-hidden="true" className="h-4 w-4" />
              {user
                ? 'Brak internetu — zapis na koncie jest niedostępny'
                : 'Tryb offline — postęp zapisuje się na tym urządzeniu'}
            </output>
          )}
          {activeBook && (
            <div className="mt-4 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              <p className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <BookOpen aria-hidden="true" className="h-4 w-4" />
                Teraz czytasz
              </p>
              <h3 className="mt-1 text-sm font-semibold break-words">
                {activeBook.title}
              </h3>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {activeView === 'original'
                  ? `${activeBook.originalReadCount ?? 0} / ${activeBook.originalPageCount ?? 0} stron`
                  : `${activeBook.readCount} / ${activeBook.totalPosts} postów`}
              </p>
            </div>
          )}
        </section>
        {children}
        <fieldset
          disabled={Boolean(auth?.loading || (user && isOffline))}
          className="space-y-4 disabled:opacity-60"
        >
          <legend className="sr-only">Ustawienia czytania</legend>

          {/* App theme */}
          <div>
            <label
              htmlFor={themeSelectId}
              className="mb-1.5 block text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400"
            >
              Motyw aplikacji
            </label>
            <div className="relative">
              <select
                id={themeSelectId}
                name="theme"
                value={settings.theme}
                onChange={(e) => {
                  const selected = THEME_OPTIONS.find(
                    (opt) => opt.value === e.target.value
                  );
                  if (selected) onUpdate({ theme: selected.value });
                }}
                className={SELECT_CLASS_NAME}
              >
                {THEME_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="settings-select-chevron pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500 dark:text-zinc-400"
              />
            </div>
          </div>

          {/* PDF page colors */}
          <div>
            <label
              htmlFor={pdfPageColorsSelectId}
              className="mb-1.5 block text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400"
            >
              Kolory stron PDF
            </label>
            <div className="relative">
              <select
                id={pdfPageColorsSelectId}
                name="pdfPageColors"
                aria-describedby={pdfPageColorsHintId}
                value={settings.pdfPageColors ?? 'original'}
                onChange={(e) => {
                  const selected = PDF_PAGE_COLOR_OPTIONS.find(
                    (opt) => opt.value === e.target.value
                  );
                  if (selected) onUpdate({ pdfPageColors: selected.value });
                }}
                className={SELECT_CLASS_NAME}
              >
                {PDF_PAGE_COLOR_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="settings-select-chevron pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500 dark:text-zinc-400"
              />
            </div>
            <p
              id={pdfPageColorsHintId}
              className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400"
            >
              Zmienia wyłącznie wygląd oryginalnych stron PDF.
            </p>
          </div>

          {/* PDF scroll direction */}
          <div>
            <label
              htmlFor={pdfScrollSelectId}
              className="mb-1.5 block text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400"
            >
              Przewijanie stron PDF
            </label>
            <div className="relative">
              <select
                id={pdfScrollSelectId}
                name="pdfScrollDirection"
                aria-describedby={pdfScrollHintId}
                value={settings.pdfScrollDirection ?? 'vertical'}
                onChange={(e) => {
                  const selected = PDF_SCROLL_OPTIONS.find(
                    (opt) => opt.value === e.target.value
                  );
                  if (selected) {
                    onUpdate({ pdfScrollDirection: selected.value });
                  }
                }}
                className={SELECT_CLASS_NAME}
              >
                {PDF_SCROLL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="settings-select-chevron pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500 dark:text-zinc-400"
              />
            </div>
            <p
              id={pdfScrollHintId}
              className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400"
            >
              Zmienia kierunek gestu przesuwania oryginalnych stron PDF oraz
              strzałek w pasku stron.
            </p>
          </div>

          {/* Font size */}
          <div>
            <label
              htmlFor={fontSizeSelectId}
              className="mb-1.5 block text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400"
            >
              Rozmiar czcionki
            </label>
            <div className="relative">
              <select
                id={fontSizeSelectId}
                name="fontSize"
                value={settings.fontSize}
                onChange={(e) => {
                  const selected = FONT_OPTIONS.find(
                    (opt) => opt.value === e.target.value
                  );
                  if (selected) onUpdate({ fontSize: selected.value });
                }}
                className={SELECT_CLASS_NAME}
              >
                {FONT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} ({opt.sample})
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="settings-select-chevron pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500 dark:text-zinc-400"
              />
            </div>
          </div>

          {/* Line spacing */}
          <div>
            <label
              htmlFor={lineSpacingSelectId}
              className="mb-1.5 block text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400"
            >
              Odstępy i interlinia
            </label>
            <div className="relative">
              <select
                id={lineSpacingSelectId}
                name="lineSpacing"
                value={settings.lineSpacing}
                onChange={(e) => {
                  const selected = SPACING_OPTIONS.find(
                    (opt) => opt.value === e.target.value
                  );
                  if (selected) onUpdate({ lineSpacing: selected.value });
                }}
                className={SELECT_CLASS_NAME}
              >
                {SPACING_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="settings-select-chevron pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500 dark:text-zinc-400"
              />
            </div>
          </div>

          {/* Toggles */}
          <div className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="thread-lines-toggle" className="cursor-pointer">
                <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Linie łączące wątek
                </span>
                <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                  Wizualna nić łącząca kolejne posty z tego samego rozdziału
                </span>
              </label>
              <input
                id="thread-lines-toggle"
                type="checkbox"
                checked={settings.showThreadLines}
                onChange={(e) =>
                  onUpdate({ showThreadLines: e.target.checked })
                }
                className="h-5 w-5 shrink-0 rounded accent-blue-600"
              />
            </div>
          </div>

          {/* Live typography preview */}
          <div className="rounded-2xl border border-[var(--reader-border)] p-3.5 transition-colors">
            <p className="mb-1 text-[11px] font-medium text-[var(--reader-text-muted)] uppercase">
              Podgląd tekstu
            </p>
            <p
              className={`text-[var(--reader-text)] ${previewSizeClass} ${previewLeadingClass}`}
            >
              Każdy akapit staje się krótkim, skupionym postem. Czytaj we
              własnym tempie bez ściany tekstu.
            </p>
          </div>
        </fieldset>

        <section
          aria-label="Open source i zgłaszanie błędów"
          className="rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
              <Code2 aria-hidden="true" className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Open source
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Licencja MIT
              </p>
            </div>
          </div>

          <div className="mt-3.5 space-y-2.5 border-t border-zinc-200 pt-3.5 dark:border-zinc-800">
            <div className="flex flex-col gap-2">
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-zinc-900 transition hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <GitHubIcon className="h-4 w-4 shrink-0 text-zinc-600 dark:text-zinc-300" />
                <span className="truncate font-mono">krychaxp/threadbook</span>
                <ExternalLink
                  aria-hidden="true"
                  className="ml-auto h-3.5 w-3.5 shrink-0 text-zinc-400"
                />
              </a>
              <a
                href={GITHUB_NEW_ISSUE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-zinc-900 transition hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <Bug
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-zinc-600 dark:text-zinc-300"
                />
                <span>Zgłoś błąd lub pomysł</span>
                <ExternalLink
                  aria-hidden="true"
                  className="ml-auto h-3.5 w-3.5 shrink-0 text-zinc-400"
                />
              </a>
            </div>
            <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
              Możesz też przejrzeć{' '}
              <a
                href={GITHUB_ISSUES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-zinc-700 underline decoration-zinc-300 underline-offset-2 transition hover:text-zinc-950 dark:text-zinc-300 dark:decoration-zinc-700 dark:hover:text-white"
              >
                otwarte zgłoszenia (Issues)
              </a>{' '}
              na GitHubie.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
