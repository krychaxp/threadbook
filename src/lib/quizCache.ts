import { useSyncExternalStore } from 'react';
import { generateQuiz } from '@/app/actions/quiz';
import {
  MAX_CONTEXT_TEXT_CHARS,
  MAX_CURRENT_TEXT_CHARS,
  MIN_QUIZ_TEXT_CHARS,
  normalizeTextForQuiz,
  QuizResponseSchema,
  type GeneratedQuiz,
} from './quizTypes';

const QUIZ_SESSION_KEY_PREFIX = 'threadbook:quiz:v1:';
const memoryQuizCache = new Map<string, GeneratedQuiz>();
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

export function getCachedQuiz(targetId: string): GeneratedQuiz | null {
  const fromMemory = memoryQuizCache.get(targetId);
  if (fromMemory) return fromMemory;

  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(
      `${QUIZ_SESSION_KEY_PREFIX}${targetId}`
    );
    if (!raw) return null;
    const parsedJson: unknown = JSON.parse(raw);
    if (
      !parsedJson ||
      typeof parsedJson !== 'object' ||
      !('model' in parsedJson)
    ) {
      return null;
    }
    const validated = QuizResponseSchema.safeParse(parsedJson);
    if (!validated.success) return null;
    const result: GeneratedQuiz = {
      questions: validated.data.questions,
      model:
        typeof (parsedJson as { model?: unknown }).model === 'string'
          ? (parsedJson as { model: string }).model
          : 'ai',
    };
    memoryQuizCache.set(targetId, result);
    return result;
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

export function setCachedQuiz(targetId: string, quiz: GeneratedQuiz): void {
  memoryQuizCache.set(targetId, quiz);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(
        `${QUIZ_SESSION_KEY_PREFIX}${targetId}`,
        JSON.stringify(quiz)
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
        if (k?.startsWith(QUIZ_SESSION_KEY_PREFIX)) keys.push(k);
      }
      for (const k of keys) window.sessionStorage.removeItem(k);
    } catch {
      // Ignore storage cleanup errors.
    }
  }
  emitQuizCacheChange();
}

export async function generateQuizFromContext(params: {
  targetId: string;
  bookTitle: string;
  chapterTitle?: string;
  currentPageNumber: number;
  previousText?: string;
  currentText: string;
  nextText?: string;
  signal?: AbortSignal;
}): Promise<GeneratedQuiz> {
  const trimmedCurrent = normalizeTextForQuiz(
    params.currentText,
    MAX_CURRENT_TEXT_CHARS
  );
  if (trimmedCurrent.length < MIN_QUIZ_TEXT_CHARS) {
    throw new Error(
      'Na tej stronie jest za mało tekstu (lub jest to skan bez warstwy tekstowej), aby wygenerować pytania.'
    );
  }

  params.signal?.throwIfAborted();
  const result = await generateQuiz({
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
  });
  params.signal?.throwIfAborted();
  if (!result.ok) throw new Error(result.error);

  setCachedQuiz(params.targetId, result.quiz);
  return result.quiz;
}
