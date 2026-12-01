'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { Modal } from './Modal';
import { generateQuizFromContext, getCachedQuiz } from '../lib/quizCache';
import type { GeneratedQuiz } from '../lib/quizTypes';

export interface PageQuizTextContext {
  previousText?: string;
  currentText: string;
  nextText?: string;
}

interface PageQuizModalProps {
  targetId: string;
  title: string;
  unitLabel?: 'strony' | 'postu';
  bookTitle: string;
  chapterTitle?: string;
  currentPageNumber: number;
  loadTextContext: () => Promise<PageQuizTextContext>;
  onClose: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

export function PageQuizModal({
  targetId,
  title,
  unitLabel = 'strony',
  bookTitle,
  chapterTitle,
  currentPageNumber,
  loadTextContext,
  onClose,
}: PageQuizModalProps) {
  const headingId = useId();
  const [cachedInitial] = useState(() => getCachedQuiz(targetId));
  const [phase, setPhase] = useState<'confirm' | 'loading' | 'error' | 'ready'>(
    cachedInitial ? 'ready' : 'confirm'
  );
  const [quiz, setQuiz] = useState<GeneratedQuiz | null>(cachedInitial);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedAnswers, setSelectedAnswers] = useState<
    Record<number, number>
  >({});
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runGenerate = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPhase('loading');
    setErrorMessage(null);
    setSelectedAnswers({});

    try {
      const textContext = await loadTextContext();
      if (controller.signal.aborted) return;

      const generated = await generateQuizFromContext({
        targetId,
        bookTitle,
        chapterTitle,
        currentPageNumber,
        previousText: textContext.previousText,
        currentText: textContext.currentText,
        nextText: textContext.nextText,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setQuiz(generated);
      setPhase('ready');
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Nie udało się wygenerować pytań do tego fragmentu.'
      );
      setPhase('error');
    }
  };

  const questions = quiz?.questions ?? [];
  const answeredCount = Object.keys(selectedAnswers).length;
  const correctCount = questions.reduce(
    (sum, q, idx) => sum + (selectedAnswers[idx] === q.correctIndex ? 1 : 0),
    0
  );
  const allAnswered =
    questions.length > 0 && answeredCount === questions.length;

  return (
    <Modal
      open
      onClose={onClose}
      label={`Test wiedzy — ${title}`}
      labelledBy={headingId}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 pb-3.5 dark:border-zinc-800">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2
              id={headingId}
              className="truncate text-sm font-bold text-zinc-900 dark:text-zinc-100"
            >
              Test wiedzy — {title}
            </h2>
            <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
              {chapterTitle ? `${bookTitle} • ${chapterTitle}` : bookTitle}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij test wiedzy"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>

      {/* Body */}
      {phase === 'confirm' && (
        <div className="space-y-4 pt-4">
          <div className="rounded-2xl border border-violet-500/20 bg-violet-500/5 p-4">
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {unitLabel === 'postu'
                ? 'Czy na pewno chcesz wygenerować pytania do tego postu?'
                : 'Czy na pewno chcesz wygenerować pytania do tej strony?'}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
              {unitLabel === 'postu'
                ? 'Treść tego postu i fragmenty sąsiednich postów zostaną wysłane do dostawcy AI, który przygotuje 2–4 pytania.'
                : 'Tekst tej strony i fragmenty sąsiednich stron zostaną wysłane do dostawcy AI, który przygotuje 2–4 pytania.'}
            </p>
            <p className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-400">
              Generowanie wymaga zalogowania.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Anuluj
            </button>
            <button
              type="button"
              onClick={() => void runGenerate()}
              className="inline-flex items-center gap-1.5 rounded-full bg-violet-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-violet-500"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Tak, generuj pytania
            </button>
          </div>
        </div>
      )}

      {phase === 'loading' && (
        <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <Loader2 className="h-6 w-6 text-violet-500 motion-safe:animate-spin" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Analizuję treść i układam pytania...
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Uwzględniam kontekst sąsiednich{' '}
              {unitLabel === 'postu' ? 'postów' : 'stron'}.
            </p>
          </div>
        </div>
      )}

      {phase === 'error' && (
        <div className="space-y-4 pt-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-red-500/25 bg-red-500/10 p-4 text-xs leading-relaxed text-red-700 dark:text-red-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Zamknij
            </button>
            <button
              type="button"
              onClick={() => void runGenerate()}
              className="inline-flex items-center gap-1.5 rounded-full bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-500"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Spróbuj ponownie
            </button>
          </div>
        </div>
      )}

      {phase === 'ready' && quiz && (
        <div className="space-y-4 pt-4">
          {allAnswered && (
            <div
              className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-xs font-semibold ${
                correctCount === questions.length
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300'
              }`}
            >
              <span>
                Wynik testu: {correctCount} / {questions.length} poprawnych
              </span>
              <span>
                {Math.round((correctCount / questions.length) * 100)}%
              </span>
            </div>
          )}

          <div className="space-y-3.5">
            {questions.map((item, qIdx) => {
              const picked = selectedAnswers[qIdx];
              const isAnswered = picked !== undefined;
              const isCorrect = picked === item.correctIndex;

              return (
                <section
                  key={`${qIdx}:${item.question}`}
                  className="rounded-2xl border border-zinc-200 bg-zinc-50/80 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/60"
                >
                  <p className="text-sm leading-snug font-semibold text-zinc-900 dark:text-zinc-100">
                    {qIdx + 1}. {item.question}
                  </p>

                  <div className="mt-2.5 space-y-1.5">
                    {item.options.map((option, optIdx) => {
                      const isThisPicked = picked === optIdx;
                      const isThisRight = item.correctIndex === optIdx;

                      let buttonStyle =
                        'border-zinc-200 bg-white text-zinc-800 hover:border-violet-400 hover:bg-violet-50/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-violet-500/60 dark:hover:bg-violet-500/10';
                      if (isAnswered) {
                        if (isThisRight) {
                          buttonStyle =
                            'border-emerald-500/60 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200';
                        } else if (isThisPicked) {
                          buttonStyle =
                            'border-red-500/60 bg-red-500/12 text-red-800 dark:text-red-200';
                        } else {
                          buttonStyle =
                            'border-zinc-200/70 bg-white/60 text-zinc-500 opacity-70 dark:border-zinc-800/70 dark:bg-zinc-900/50 dark:text-zinc-400';
                        }
                      }

                      return (
                        <button
                          key={`${qIdx}:${optIdx}`}
                          type="button"
                          disabled={isAnswered}
                          onClick={() =>
                            setSelectedAnswers((prev) =>
                              prev[qIdx] !== undefined
                                ? prev
                                : { ...prev, [qIdx]: optIdx }
                            )
                          }
                          className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left text-xs leading-relaxed transition ${buttonStyle}`}
                        >
                          <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border border-current/25 text-[10px] font-bold">
                            {OPTION_LETTERS[optIdx]}
                          </span>
                          <span className="min-w-0 flex-1">{option}</span>
                          {isAnswered && isThisRight && (
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                          )}
                          {isAnswered && isThisPicked && !isThisRight && (
                            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {isAnswered && (
                    <p
                      className={`mt-2.5 text-[11px] leading-relaxed ${
                        isCorrect
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      {item.explanation}
                    </p>
                  )}
                </section>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => void runGenerate()}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Wygeneruj nowe
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              Zamknij
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
