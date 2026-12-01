'use client';

import { CheckCircle2, AlertCircle, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  kind: 'success' | 'error' | 'info';
  text: string;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  const isError = toast?.kind === 'error';
  const Icon = isError ? AlertCircle : CheckCircle2;

  return (
    <div
      className={
        toast
          ? `fixed bottom-[calc(var(--bottom-nav-height)+1rem)] left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-3 rounded-2xl border px-4 py-3 shadow-xl backdrop-blur-md ${
              isError
                ? 'border-red-500/30 bg-red-950/90 text-red-50 dark:bg-red-950/95'
                : 'border-zinc-200 bg-white/95 text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-100'
            }`
          : 'sr-only'
      }
    >
      {toast && (
        <Icon
          aria-hidden="true"
          className={`mt-0.5 h-5 w-5 shrink-0 ${isError ? 'text-red-400' : 'text-emerald-500'}`}
        />
      )}
      <output className="flex-1 text-sm leading-snug">
        {toast && <span key={toast.id}>{toast.text}</span>}
      </output>
      {toast && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Zamknij powiadomienie"
          className="rounded-lg p-1 opacity-70 transition hover:opacity-100"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
