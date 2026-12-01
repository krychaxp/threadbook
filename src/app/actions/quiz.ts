'use server';

import { claimRequestQuota } from '@/lib/requestQuota';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { env } from '@/utils/env';
import {
  MAX_CONTEXT_TEXT_CHARS,
  MAX_CURRENT_TEXT_CHARS,
  normalizeTextForQuiz,
  QuizRequestSchema,
  QuizResponseSchema,
  type GeneratedQuiz,
  type QuizQuestion,
} from '@/lib/quizTypes';

const AI_GATEWAY_CHAT_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';

const QUIZ_MODEL_CANDIDATES = [
  'nvidia/nemotron-3.5-lightning-free',
  'google/gemini-2.5-flash-lite',
  'openai/gpt-4.1-nano',
] as const;

interface GatewayResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

function getGatewayApiKey(): string | undefined {
  const raw =
    process.env.NODE_ENV === 'test'
      ? process.env.AI_GATEWAY_API_KEY
      : env.AI_GATEWAY_API_KEY;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;

  try {
    const parsed: unknown = JSON.parse(candidate.slice(start, end + 1));
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function shuffleQuestionOptions(item: QuizQuestion): QuizQuestion {
  const indexed = item.options.map((text, idx) => ({
    text,
    isCorrect: idx === item.correctIndex,
  }));
  for (let i = indexed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indexed[i], indexed[j]] = [indexed[j], indexed[i]];
  }
  const correctIndex = indexed.findIndex((o) => o.isCorrect) as 0 | 1 | 2 | 3;
  return {
    ...item,
    options: [
      indexed[0].text,
      indexed[1].text,
      indexed[2].text,
      indexed[3].text,
    ],
    correctIndex,
  };
}

function parseQuizQuestions(rawContent: string): QuizQuestion[] | null {
  const obj = extractJsonObject(rawContent);
  if (!obj) return null;

  // Clamp at most 4 questions in case a model returns 5
  const rawQuestions = Array.isArray(obj.questions)
    ? obj.questions.slice(0, 4)
    : obj.questions;

  const parsed = QuizResponseSchema.safeParse({ questions: rawQuestions });
  if (!parsed.success) return null;
  return parsed.data.questions.map(shuffleQuestionOptions);
}

function buildMessages(input: {
  bookTitle: string;
  chapterTitle?: string;
  currentPageNumber: number;
  currentText: string;
  previousText?: string;
  nextText?: string;
}): Array<{ role: 'system' | 'user'; content: string }> {
  const current = normalizeTextForQuiz(
    input.currentText,
    MAX_CURRENT_TEXT_CHARS
  );
  const previous = input.previousText
    ? normalizeTextForQuiz(input.previousText, MAX_CONTEXT_TEXT_CHARS)
    : '';
  const next = input.nextText
    ? normalizeTextForQuiz(input.nextText, MAX_CONTEXT_TEXT_CHARS)
    : '';

  const system = [
    'Jesteś nauczycielem tworzącym krótki test sprawdzający zrozumienie tekstu z książki.',
    'Zasady bezwzględne:',
    '1. Wygeneruj od 2 do 4 zamkniętych pytań wielokrotnego wyboru (2–3 przy krótszym fragmencie, 3–4 przy gęstej treści).',
    '2. Poprzednia i kolejna strona służą WYŁĄCZNIE do zrozumienia kontekstu (ciągłość zdania, zaimki, tło wątku). Każde pytanie i odpowiedź muszą dotyczyć treści z [BIEŻĄCA STRONA].',
    '3. Każde pytanie musi mieć dokładnie 4 sensowne, rozłączne opcje odpowiedzi (tylko jedna poprawna) oraz krótkie 1-zdaniowe wyjaśnienie oparte wyłącznie na [BIEŻĄCA STRONA] bez dopisywania przykładów spoza tekstu.',
    '4. Pisz w języku, w którym napisana jest [BIEŻĄCA STRONA] (zazwyczaj po polsku).',
    '5. Zwróć WYŁĄCZNIE czysty JSON bez markdowna: {"questions":[{"question":string,"options":[string,string,string,string],"correctIndex":0|1|2|3,"explanation":string}]}.',
  ].join('\n');

  const userParts = [
    `Książka: ${input.bookTitle}`,
    input.chapterTitle ? `Rozdział: ${input.chapterTitle}` : null,
    `Numer bieżącej strony/fragmentu: ${input.currentPageNumber}`,
    previous ? `\n[POPRZEDNIA STRONA - TYLKO KONTEKST]\n${previous}` : null,
    `\n[BIEŻĄCA STRONA - PODSTAWA PYTAŃ]\n${current}`,
    next ? `\n[KOLEJNA STRONA - TYLKO KONTEKST]\n${next}` : null,
  ].filter(Boolean);

  return [
    { role: 'system', content: system },
    { role: 'user', content: userParts.join('\n') },
  ];
}

async function requestModelQuiz(
  apiKey: string,
  model: string,
  messages: Array<{ role: 'system' | 'user'; content: string }>
): Promise<QuizQuestion[]> {
  const body: Record<string, unknown> = {
    model,
    messages,
    temperature: 0.2,
    max_tokens: 1100,
    response_format: { type: 'json_object' },
  };

  if (model !== 'openai/gpt-4.1-nano') {
    body.reasoning = { enabled: false };
  }

  const response = await fetch(AI_GATEWAY_CHAT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await response
    .json()
    .catch(() => null)) as GatewayResponse | null;

  if (!response.ok) {
    throw new Error(`AI Gateway HTTP ${response.status} (${model})`);
  }

  const rawContent = data?.choices?.[0]?.message?.content;
  if (!rawContent || typeof rawContent !== 'string') {
    throw new Error(`Pusta odpowiedź modelu (${model}).`);
  }

  const questions = parseQuizQuestions(rawContent);
  if (!questions) {
    throw new Error(`Niepoprawny format JSON z modelu (${model}).`);
  }

  return questions;
}

type QuizActionResult =
  | { ok: true; quiz: GeneratedQuiz }
  | { ok: false; error: string };

export async function generateQuiz(input: unknown): Promise<QuizActionResult> {
  const apiKey = getGatewayApiKey();
  if (!apiKey) {
    return { ok: false, error: 'Generowanie testów wiedzy nie jest włączone.' };
  }

  const parsedRequest = QuizRequestSchema.safeParse(input);
  if (!parsedRequest.success) {
    return { ok: false, error: 'Nieprawidłowe dane do wygenerowania testu.' };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      ok: false,
      error: 'Generowanie testów wiedzy jest chwilowo niedostępne.',
    };
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user || user.is_anonymous) {
    return { ok: false, error: 'Zaloguj się, aby wygenerować test wiedzy.' };
  }

  const quota = await claimRequestQuota('quiz', user.id);
  if (quota === 'limited') {
    return {
      ok: false,
      error:
        'Dzienny limit generowania testów został wykorzystany. Spróbuj jutro po północy UTC.',
    };
  }
  if (quota === 'unavailable') {
    return {
      ok: false,
      error: 'Generowanie testów wiedzy jest chwilowo niedostępne.',
    };
  }

  const messages = buildMessages(parsedRequest.data);
  for (const model of QUIZ_MODEL_CANDIDATES) {
    try {
      const questions = await requestModelQuiz(apiKey, model, messages);
      return { ok: true, quiz: { questions, model } };
    } catch (error) {
      // Keep user text and provider response bodies out of logs.
      console.warn(
        'Quiz generation failed',
        model,
        error instanceof Error ? error.name : 'UnknownError'
      );
    }
  }

  return {
    ok: false,
    error: 'Nie udało się wygenerować pytań. Spróbuj ponownie za chwilę.',
  };
}
