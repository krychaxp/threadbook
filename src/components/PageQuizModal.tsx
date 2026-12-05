'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mic,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { Modal } from './Modal';
import { evaluateRecallFromContext, getCachedQuiz } from '../lib/quizCache';
import {
  MAX_RECALL_ANSWER_CHARS,
  MAX_RECORDING_SECONDS,
  MIN_RECALL_ANSWER_CHARS,
  type RecallEvaluation,
  type RecallVerdict,
} from '../lib/quizTypes';
import {
  blobToRecallAudio,
  formatRecordingDuration,
  useVoiceRecorder,
} from '../lib/useVoiceRecorder';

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

const VERDICT_STYLES: Record<
  RecallVerdict,
  {
    title: string;
    containerClass: string;
    iconClass: string;
  }
> = {
  strong: {
    title: 'Świetnie — główny wątek zapamiętany',
    containerClass:
      'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100',
    iconClass: 'text-emerald-600 dark:text-emerald-400',
  },
  partial: {
    title: 'Częściowo — warto uzupełnić kilka rzeczy',
    containerClass:
      'border-amber-500/35 bg-amber-500/10 text-amber-950 dark:text-amber-100',
    iconClass: 'text-amber-600 dark:text-amber-400',
  },
  missed: {
    title: 'Główny wątek umknął — zajrzyj jeszcze raz',
    containerClass:
      'border-red-500/30 bg-red-500/10 text-red-950 dark:text-red-100',
    iconClass: 'text-red-600 dark:text-red-400',
  },
};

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
  const textareaId = useId();
  const [cachedInitial] = useState(() => getCachedQuiz(targetId));
  const [phase, setPhase] = useState<'input' | 'loading' | 'error' | 'ready'>(
    cachedInitial ? 'ready' : 'input'
  );
  const [evaluation, setEvaluation] = useState<RecallEvaluation | null>(
    cachedInitial
  );
  const [answerDraft, setAnswerDraft] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submittingAudio, setSubmittingAudio] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const recorder = useVoiceRecorder();

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const trimmedAnswer = answerDraft.trim();
  const hasValidText = trimmedAnswer.length >= MIN_RECALL_ANSWER_CHARS;
  const hasAudio = recorder.state === 'recorded' && recorder.audioBlob !== null;
  const isRecordingOrRequesting =
    recorder.state === 'recording' || recorder.state === 'requesting';
  const canSubmit = !isRecordingOrRequesting && (hasValidText || hasAudio);

  const handleSubmit = async () => {
    if (!canSubmit) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSubmittingAudio(hasAudio);
    setPhase('loading');
    setErrorMessage(null);

    try {
      const [textContext, audioPayload] = await Promise.all([
        loadTextContext(),
        hasAudio && recorder.audioBlob
          ? blobToRecallAudio(recorder.audioBlob, recorder.elapsedSec)
          : Promise.resolve(undefined),
      ]);
      if (controller.signal.aborted) return;

      const result = await evaluateRecallFromContext({
        targetId,
        bookTitle,
        chapterTitle,
        currentPageNumber,
        previousText: textContext.previousText,
        currentText: textContext.currentText,
        nextText: textContext.nextText,
        ...(hasValidText ? { userAnswer: trimmedAnswer } : {}),
        ...(audioPayload ? { audio: audioPayload } : {}),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setEvaluation(result);
      setPhase('ready');
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Nie udało się ocenić odpowiedzi do tego fragmentu.'
      );
      setPhase('error');
    }
  };

  const handleRetryNewAnswer = () => {
    recorder.clearRecording();
    setAnswerDraft('');
    setErrorMessage(null);
    setPhase('input');
  };

  const questionPrompt =
    unitLabel === 'postu'
      ? 'Co zapamiętałeś z tego fragmentu?'
      : 'Co zapamiętałeś z tej strony?';

  const verdictStyle = evaluation
    ? VERDICT_STYLES[evaluation.feedback.verdict]
    : null;

  return (
    <Modal
      open
      onClose={onClose}
      label={`Test — ${title}`}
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
              Test — {title}
            </h2>
            <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
              {chapterTitle ? `${bookTitle} • ${chapterTitle}` : bookTitle}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij test"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>

      {/* Body */}
      {phase === 'input' && (
        <div className="space-y-4 pt-4">
          <div className="space-y-1">
            <label
              htmlFor={textareaId}
              className="block text-base font-bold text-zinc-900 dark:text-zinc-100"
            >
              {questionPrompt}
            </label>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Opisz swoimi słowami główny wątek i najważniejsze informacje —
              napisz odpowiedź albo nagraj krótką głosówkę.
            </p>
          </div>

          <div className="space-y-1.5">
            <textarea
              id={textareaId}
              value={answerDraft}
              onChange={(e) => setAnswerDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              rows={4}
              maxLength={MAX_RECALL_ANSWER_CHARS}
              placeholder="Napisz w kilku zdaniach, co zapamiętałeś..."
              className="w-full resize-y rounded-2xl border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 text-sm leading-relaxed text-zinc-900 transition placeholder:text-zinc-400 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-violet-400 dark:focus:bg-zinc-950"
            />
            <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>Ctrl/Cmd + Enter, aby wysłać</span>
              <span>
                {answerDraft.length} / {MAX_RECALL_ANSWER_CHARS}
              </span>
            </div>
          </div>

          {/* Voice recording section */}
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50/80 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                <Mic className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                <span>Głosówka</span>
              </div>

              {recorder.isSupported && recorder.state === 'idle' && (
                <button
                  type="button"
                  onClick={() => void recorder.startRecording()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-3.5 py-1.5 text-xs font-semibold text-violet-700 transition hover:bg-violet-500/20 dark:text-violet-300"
                >
                  <Mic className="h-3.5 w-3.5" />
                  Nagraj głosówkę
                </button>
              )}

              {recorder.state === 'requesting' && (
                <button
                  type="button"
                  disabled
                  className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/30 bg-violet-500/10 px-3.5 py-1.5 text-xs font-semibold text-violet-700 opacity-70 dark:text-violet-300"
                >
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                  Łączenie z mikrofonem...
                </button>
              )}

              {recorder.state === 'recording' && (
                <div className="flex items-center gap-2.5">
                  <output
                    aria-live="polite"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 tabular-nums dark:text-red-400"
                  >
                    <span className="h-2 w-2 rounded-full bg-red-500 motion-safe:animate-pulse" />
                    Nagrywanie {formatRecordingDuration(recorder.elapsedSec)} /{' '}
                    {formatRecordingDuration(MAX_RECORDING_SECONDS)}
                  </output>
                  <button
                    type="button"
                    onClick={recorder.stopRecording}
                    className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-red-500"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    Zatrzymaj
                  </button>
                </div>
              )}

              {recorder.state === 'recorded' && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-emerald-700 tabular-nums dark:text-emerald-400">
                    Nagrano ({formatRecordingDuration(recorder.elapsedSec)})
                  </span>
                  <button
                    type="button"
                    onClick={recorder.clearRecording}
                    aria-label="Usuń nagranie głosowe"
                    className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-600 dark:border-zinc-700 dark:text-zinc-300 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3 w-3" />
                    Usuń
                  </button>
                </div>
              )}
            </div>

            {!recorder.isSupported && (
              <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                Twoja przeglądarka nie obsługuje nagrywania głosu — wpisz
                odpowiedź w polu powyżej.
              </p>
            )}

            {recorder.state === 'recorded' && recorder.audioUrl && (
              <div className="mt-2.5">
                <audio
                  controls
                  src={recorder.audioUrl}
                  aria-label="Podgląd nagranej głosówki"
                  className="h-10 w-full"
                >
                  <track kind="captions" />
                </audio>
              </div>
            )}

            {recorder.error && (
              <p
                role="alert"
                className="mt-2 flex items-start gap-1.5 text-[11px] text-red-600 dark:text-red-400"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{recorder.error}</span>
              </p>
            )}
          </div>

          <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            {unitLabel === 'postu'
              ? 'Po kliknięciu „Wyślij” Twoja odpowiedź (lub głosówka) oraz tekst tego i sąsiednich fragmentów zostaną wysłane do dostawcy AI. Wymaga zalogowania.'
              : 'Po kliknięciu „Wyślij” Twoja odpowiedź (lub głosówka) oraz tekst tej i sąsiednich stron zostaną wysłane do dostawcy AI. Wymaga zalogowania.'}
          </p>

          <div className="flex items-center justify-end gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Anuluj
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-1.5 rounded-full bg-violet-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-violet-500 disabled:pointer-events-none disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              Wyślij
            </button>
          </div>
        </div>
      )}

      {phase === 'loading' && (
        <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <Loader2 className="h-6 w-6 text-violet-500 motion-safe:animate-spin" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              {submittingAudio
                ? 'Analizuję głosówkę i sprawdzam odpowiedź...'
                : 'Sprawdzam, co zapamiętałeś...'}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Porównuję Twoją odpowiedź z treścią{' '}
              {unitLabel === 'postu' ? 'fragmentu' : 'strony'} i sąsiednim
              kontekstem.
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
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPhase('input')}
              className="rounded-full border border-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Wróć do odpowiedzi
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-1.5 rounded-full bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:pointer-events-none disabled:opacity-45"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Spróbuj ponownie
            </button>
          </div>
        </div>
      )}

      {phase === 'ready' && evaluation && verdictStyle && (
        <div className="space-y-4 pt-4">
          {/* Verdict Banner */}
          <div
            className={`rounded-2xl border p-4 ${verdictStyle.containerClass}`}
          >
            <div className="flex items-start gap-2.5">
              {evaluation.feedback.verdict === 'strong' && (
                <CheckCircle2
                  className={`mt-0.5 h-5 w-5 shrink-0 ${verdictStyle.iconClass}`}
                />
              )}
              {evaluation.feedback.verdict === 'partial' && (
                <AlertCircle
                  className={`mt-0.5 h-5 w-5 shrink-0 ${verdictStyle.iconClass}`}
                />
              )}
              {evaluation.feedback.verdict === 'missed' && (
                <XCircle
                  className={`mt-0.5 h-5 w-5 shrink-0 ${verdictStyle.iconClass}`}
                />
              )}
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-bold">{verdictStyle.title}</p>
                <p className="text-xs leading-relaxed opacity-90">
                  {evaluation.feedback.summary}
                </p>
              </div>
            </div>
          </div>

          {/* User answer / voice transcript recap */}
          {(evaluation.feedback.transcript || evaluation.userAnswer) && (
            <section className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/50">
              <p className="text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
                {evaluation.feedback.transcript && evaluation.userAnswer
                  ? 'Twoja odpowiedź (tekst + głosówka)'
                  : evaluation.feedback.transcript
                    ? 'Twoja głosówka (transkrypcja)'
                    : 'Twoja odpowiedź'}
              </p>
              {evaluation.userAnswer && (
                <p className="mt-1.5 text-xs leading-relaxed whitespace-pre-line text-zinc-700 dark:text-zinc-300">
                  {evaluation.userAnswer}
                </p>
              )}
              {evaluation.feedback.transcript && (
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-700 italic dark:text-zinc-300">
                  „{evaluation.feedback.transcript}”
                </p>
              )}
            </section>
          )}

          {/* Remembered points */}
          {evaluation.feedback.remembered.length > 0 && (
            <section className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3.5">
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                Dobrze zapamiętane
              </h3>
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                {evaluation.feedback.remembered.map((point) => (
                  <li key={point} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Missed points */}
          <section className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-3.5">
            <h3 className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {unitLabel === 'postu'
                ? 'O czym warto jeszcze pamiętać z tego fragmentu'
                : 'O czym warto jeszcze pamiętać z tej strony'}
            </h3>
            {evaluation.feedback.missed.length > 0 ? (
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
                {evaluation.feedback.missed.map((point) => (
                  <li key={point} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                Nie pominięto żadnego kluczowego wątku.
              </p>
            )}
          </section>

          {/* Main takeaway */}
          <section className="rounded-2xl border border-violet-500/20 bg-violet-500/5 p-3.5">
            <h3 className="text-xs font-bold text-violet-800 dark:text-violet-300">
              Główny wątek
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
              {evaluation.feedback.mainTakeaway}
            </p>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
            <button
              type="button"
              onClick={handleRetryNewAnswer}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Spróbuj jeszcze raz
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
