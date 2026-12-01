'use client';

import { useId } from 'react';
import { PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { Modal } from './Modal';

interface InstallAppModalProps {
  open: boolean;
  onClose: () => void;
}

export function InstallAppModal({ open, onClose }: InstallAppModalProps) {
  const headingId = useId();

  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Zainstaluj aplikację ThreadBook"
      labelledBy={headingId}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
            <Smartphone aria-hidden="true" className="h-5 w-5" />
          </span>
          <div>
            <h2 id={headingId} className="text-lg font-bold">
              Zainstaluj ThreadBook
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Dodaj aplikację na ekran początkowy
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij instrukcję instalacji"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>

      <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
        Zainstalowany ThreadBook uruchamia się na pełnym ekranie jak natywna
        aplikacja i umożliwia włączenie przypomnień o czytaniu na iPhone i
        iPadzie.
      </p>

      <ol className="mt-4 space-y-3 text-sm text-zinc-800 dark:text-zinc-200">
        <li className="flex items-start gap-3 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/60">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-xs font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
            1
          </span>
          <span className="leading-snug">
            Dotknij przycisku{' '}
            <strong className="inline-flex items-center gap-1 align-baseline font-semibold">
              <Share aria-hidden="true" className="inline h-3.5 w-3.5" />
              Udostępnij
            </strong>{' '}
            na pasku przeglądarki.
          </span>
        </li>
        <li className="flex items-start gap-3 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/60">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-xs font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
            2
          </span>
          <span className="leading-snug">
            Przewiń menu i wybierz{' '}
            <strong className="inline-flex items-center gap-1 align-baseline font-semibold">
              <PlusSquare aria-hidden="true" className="inline h-3.5 w-3.5" />
              Dodaj do ekranu początkowego
            </strong>
            .
          </span>
        </li>
        <li className="flex items-start gap-3 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/60">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-xs font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
            3
          </span>
          <span className="leading-snug">
            Zatwierdź przyciskiem <strong>Dodaj</strong> w prawym górnym rogu.
          </span>
        </li>
      </ol>

      <button
        type="button"
        onClick={onClose}
        className="mt-5 w-full rounded-2xl bg-zinc-900 py-3 text-sm font-semibold text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
      >
        Rozumiem
      </button>
    </Modal>
  );
}
