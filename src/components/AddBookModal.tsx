'use client';

import { useId, useRef, useState } from 'react';
import { AlertTriangle, FileText, Loader2, Upload, X } from 'lucide-react';
import { importBookFile } from '../lib/bookImporter';
import { formatMegabytes, type StorageQuotaStats } from '../lib/limits';
import { Modal } from './Modal';
import { useAuth } from './AuthProvider';

interface AddBookModalProps {
  open: boolean;
  quota?: StorageQuotaStats;
  onClose: () => void;
  onOpenBook: (bookId: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export function AddBookModal({
  open,
  quota,
  onClose,
  onOpenBook,
  onNotify,
}: AddBookModalProps) {
  const { user } = useAuth();
  const headingId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({
    percent: 0,
    message: '',
  });
  const [importError, setImportError] = useState<string | null>(null);

  const isQuotaFull = Boolean(
    quota && (quota.isBookLimitReached || quota.isStorageFull)
  );

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || importing) return;
    const file = files[0];

    setImportError(null);
    setImporting(true);
    setImportProgress({ percent: 2, message: 'Przygotowywanie pliku...' });

    try {
      const result = await importBookFile(file, (percent, message) => {
        setImportProgress({ percent, message });
      });
      const countSummary =
        result.book.totalPosts > 0
          ? `${result.book.totalPosts} postów`
          : `${result.book.originalPageCount ?? 0} stron`;
      if (result.notice) {
        onNotify(
          'info',
          `Zaimportowano „${result.book.title}” (${countSummary}). ${result.notice}`
        );
      } else {
        onNotify(
          'success',
          `Zaimportowano „${result.book.title}” (${countSummary}).`
        );
      }
      onOpenBook(result.book.id);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Nie udało się zaimportować książki.';
      setImportError(message);
    } finally {
      setImporting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Dodaj książkę"
      labelledBy={headingId}
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-lg font-bold">
            Dodaj książkę
          </h2>
          {quota && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Książki: {quota.bookCount} / {quota.maxBooks} • Wolne miejsce:{' '}
              {formatMegabytes(quota.remainingBytes)} z 50 MB
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij dodawanie"
          className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      {/* Upload Dropzone */}
      <section aria-label="Dodaj ebooka">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!isQuotaFull) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (!isQuotaFull) void handleFiles(e.dataTransfer.files);
          }}
          className={`relative rounded-3xl border-2 border-dashed p-5 text-center transition sm:p-6 ${
            isDragging
              ? 'border-blue-500 bg-blue-500/5'
              : 'border-zinc-300 bg-white hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/60 dark:hover:border-zinc-700'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.epub,application/pdf,application/epub+zip"
            className="hidden"
            onChange={(e) => void handleFiles(e.target.files)}
          />

          {importing ? (
            <div className="space-y-3 py-2">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-500">
                <Loader2 className="h-6 w-6 motion-safe:animate-spin" />
              </div>
              <div>
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {importProgress.message || 'Przetwarzanie ebooka...'}
                </p>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  Parsowanie, dzielenie na posty i automatyczna kompresja dużych
                  PDF-ów
                </p>
              </div>
              <div className="mx-auto h-2 w-full max-w-xs overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                <div
                  className="h-full rounded-full bg-blue-500 duration-200 motion-safe:transition-[width]"
                  style={{ width: `${Math.max(4, importProgress.percent)}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                <Upload className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Wgraj książkę PDF lub EPUB
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                  Przeciągnij plik tutaj lub wybierz z dysku. Duże pliki PDF są
                  automatycznie kompresowane.{' '}
                  {user
                    ? 'Książki zapisują się na Twoim koncie w chmurze.'
                    : 'Książki i postęp zapisują się tylko na tym urządzeniu.'}{' '}
                  Limit biblioteki: 5 książek / 50 MB.
                </p>
              </div>
              <div className="flex flex-col items-center gap-2.5">
                <button
                  type="button"
                  disabled={isQuotaFull}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-full bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 motion-safe:active:scale-[0.98] dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                >
                  <FileText className="h-4 w-4" />
                  {quota?.isBookLimitReached
                    ? 'Osiągnięto limit 5 książek'
                    : quota?.isStorageFull
                      ? 'Wyczerpano limit 50 MB'
                      : 'Wybierz plik PDF / EPUB'}
                </button>
              </div>
            </div>
          )}
        </div>

        {importError && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
            <div className="flex-1">
              <p className="font-semibold">Nie można zaimportować pliku</p>
              <p className="mt-0.5 text-xs leading-relaxed opacity-90">
                {importError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setImportError(null)}
              aria-label="Zamknij błąd"
              className="rounded-lg p-1 opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </section>
    </Modal>
  );
}
