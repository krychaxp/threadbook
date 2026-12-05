import { useSyncExternalStore } from 'react';
import { evaluatePageRecall } from '@/app/actions/quiz';
import {
  MAX_CONTEXT_TEXT_CHARS,
  MAX_CURRENT_TEXT_CHARS,
  MIN_QUIZ_TEXT_CHARS,
  MIN_RECALL_ANSWER_CHARS,
  normalizeTextForQuiz,
  RecallEvaluationSchema,
  type RecallAudioPayload,
  type RecallEvaluation,
} from './quizTypes';

const RECALL_SESSION_KEY_PREFIX = 'threadbook:recall:v1:';
const memoryQuizCache = new Map<string, RecallEvaluation>();
const quizListeners = new Set<() => void>();

function emitQuizCacheChange(): void {
  for (const listener of quizListeners) {
    listener();
  }
}

export function subscribeQuizCache(listener: () => void): () => void {
  quizListeners.add(listener);
  return () => {
    quizListeners.delete(listener);
  };
}

export function getCachedQuiz(targetId: string): RecallEvaluation | null {
  const fromMemory = memoryQuizCache.get(targetId);
  if (fromMemory) return fromMemory;

  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(
      `${RECALL_SESSION_KEY_PREFIX}${targetId}`
    );
    if (!raw) return null;
    const parsedJson: unknown = JSON.parse(raw);
    const validated = RecallEvaluationSchema.safeParse(parsedJson);
    if (!validated.success) return null;
    memoryQuizCache.set(targetId, validated.data);
    return validated.data;
  } catch {
    return null;
  }
}

export function hasCachedQuiz(targetId: string): boolean {
  if (!targetId) return false;
  return getCachedQuiz(targetId) !== null;
}

export function useHasCachedQuiz(targetId: string | null): boolean {
  return useSyncExternalStore(
    subscribeQuizCache,
    () => (targetId ? hasCachedQuiz(targetId) : false),
    () => false
  );
}

export function setCachedQuiz(
  targetId: string,
  evaluation: RecallEvaluation
): void {
  memoryQuizCache.set(targetId, evaluation);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(
        `${RECALL_SESSION_KEY_PREFIX}${targetId}`,
        JSON.stringify(evaluation)
      );
    } catch {
      // Best-effort session cache only.
    }
  }
  emitQuizCacheChange();
}

export function clearQuizCache(): void {
  memoryQuizCache.clear();
  if (typeof window !== 'undefined') {
    try {
      const keys: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k?.startsWith(RECALL_SESSION_KEY_PREFIX)) keys.push(k);
      }
      for (const k of keys) window.sessionStorage.removeItem(k);
    } catch {
      // Ignore storage cleanup errors.
    }
  }
  emitQuizCacheChange();
}

export async function evaluateRecallFromContext(params: {
  targetId: string;
  bookTitle: string;
  chapterTitle?: string;
  currentPageNumber: number;
  previousText?: string;
  currentText: string;
  nextText?: string;
  userAnswer?: string;
  audio?: RecallAudioPayload;
  signal?: AbortSignal;
}): Promise<RecallEvaluation> {
  const trimmedCurrent = normalizeTextForQuiz(
    params.currentText,
    MAX_CURRENT_TEXT_CHARS
  );
  if (trimmedCurrent.length < MIN_QUIZ_TEXT_CHARS) {
    throw new Error(
      'Na tej stronie jest za mało tekstu (lub jest to skan bez warstwy tekstowej), aby sprawdzić zapamiętaną treść.'
    );
  }

  const trimmedAnswer = params.userAnswer?.trim() ?? '';
  if (trimmedAnswer.length < MIN_RECALL_ANSWER_CHARS && !params.audio) {
    throw new Error('Wpisz krótką odpowiedź albo nagraj głosówkę.');
  }

  params.signal?.throwIfAborted();
  const result = await evaluatePageRecall({
    bookTitle: params.bookTitle,
    chapterTitle: params.chapterTitle,
    currentPageNumber: params.currentPageNumber,
    previousText:
      params.previousText &&
      normalizeTextForQuiz(params.previousText, MAX_CONTEXT_TEXT_CHARS),
    currentText: trimmedCurrent,
    nextText:
      params.nextText &&
      normalizeTextForQuiz(params.nextText, MAX_CONTEXT_TEXT_CHARS),
    ...(trimmedAnswer.length >= MIN_RECALL_ANSWER_CHARS
      ? { userAnswer: trimmedAnswer }
      : {}),
    ...(params.audio ? { audio: params.audio } : {}),
  });
  params.signal?.throwIfAborted();
  if (!result.ok) throw new Error(result.error);

  setCachedQuiz(params.targetId, result.evaluation);
  return result.evaluation;
}
