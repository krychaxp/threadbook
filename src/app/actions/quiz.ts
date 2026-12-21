'use server';

import { claimRequestQuota } from '@/lib/requestQuota';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { env } from '@/utils/env';
import { RecallFeedbackSchema, RecallRequestSchema } from '@/lib/quizSchemas';
import {
  MAX_CONTEXT_TEXT_CHARS,
  MAX_CURRENT_TEXT_CHARS,
  normalizeAudioDataUrl,
  normalizeTextForQuiz,
  type RecallEvaluation,
  type RecallFeedback,
  type RecallRequestPayload,
} from '@/lib/quizTypes';

const AI_GATEWAY_CHAT_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';

const TEXT_MODEL_CANDIDATES = [
  'nvidia/nemotron-3.5-lightning-free',
  'google/gemini-2.5-flash-lite',
  'openai/gpt-4.1-nano',
] as const;

const AUDIO_MODEL_CANDIDATES = [
  'google/gemini-2.5-flash-lite',
  'google/gemini-2.5-flash',
] as const;

type GatewayUserContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | {
          type: 'file';
          file: {
            filename: string;
            file_data: string;
          };
        }
    >;

interface GatewayMessage {
  role: 'system' | 'user';
  content: GatewayUserContent;
}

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

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
    .slice(0, 5);
}

function parseRecallFeedback(
  rawContent: string,
  usedAudio: boolean
): RecallFeedback | null {
  const obj = extractJsonObject(rawContent);
  if (!obj) return null;

  const rawTranscript =
    usedAudio && typeof obj.transcript === 'string' && obj.transcript.trim()
      ? obj.transcript.trim()
      : undefined;

  const candidate = {
    verdict: obj.verdict,
    summary: obj.summary,
    remembered: normalizeStringList(obj.remembered),
    missed: normalizeStringList(obj.missed),
    mainTakeaway: obj.mainTakeaway,
    ...(rawTranscript ? { transcript: rawTranscript } : {}),
  };

  const parsed = RecallFeedbackSchema.safeParse(candidate);
  if (!parsed.success) return null;
  return parsed.data;
}

function buildMessages(input: RecallRequestPayload): GatewayMessage[] {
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
  const hasAudio = Boolean(input.audio);
  const hasWrittenAnswer = Boolean(input.userAnswer);

  const system = [
    'Jesteś wymagającym, ale życzliwym trenerem aktywnego czytania (active recall).',
    'Twoim zadaniem jest sprawdzić, co czytelnik zapamiętał z [BIEŻĄCA STRONA] na podstawie jego odpowiedzi (pisemnej i/lub załączonego nagrania głosowego).',
    'Zasady bezwzględne:',
    '1. Oceniaj odpowiedź WYŁĄCZNIE względem faktów, tez i głównego wątku z [BIEŻĄCA STRONA].',
    '2. [POPRZEDNIA STRONA] i [KOLEJNA STRONA] służą WYŁĄCZNIE do zrozumienia kontekstu (ciągłość zdania, zaimki, tło wątku). Nigdy nie zarzucaj czytelnikowi, że pominął coś występującego tylko na sąsiednich stronach.',
    '3. Sprawdź, czy czytelnik uchwycił główny wątek [BIEŻĄCA STRONA] oraz wskaż konkretnie: co dobrze zapamiętał i o czym ważnym z tej strony zapomniał lub co przekręcił.',
    '4. Wybierz verdict:',
    '   - "strong": czytelnik trafnie uchwycił główny wątek i kluczowe punkty strony.',
    '   - "partial": czytelnik pamięta ogólny temat lub część faktów, ale pominął istotne elementy głównego wątku.',
    '   - "missed": czytelnik nie uchwycił głównego wątku, odpowiedział błędnie/obok tematu albo nagranie jest puste/niezrozumiałe.',
    '5. Pisz bezpośrednio do czytelnika, konkretnie i zwięźle, w języku [BIEŻĄCA STRONA] (zazwyczaj po polsku).',
    hasAudio
      ? '6. Ponieważ dołączono nagranie głosowe, dodaj pole "transcript" z wierną transkrypcją wypowiedzi użytkownika. Jeśli oprócz głosówki jest też tekst pisemny, oceń oba łącznie.'
      : '6. Nie dodawaj pola "transcript" (odpowiedź jest wyłącznie pisemna).',
    '7. Zwróć WYŁĄCZNIE czysty JSON bez markdowna: {"verdict":"strong"|"partial"|"missed","summary":string,"remembered":[string],"missed":[string],"mainTakeaway":string' +
      (hasAudio ? ',"transcript":string' : '') +
      '}.',
    '   - summary: 2–3 zwięzłe zdania feedbacku (co poszło dobrze i na co zwrócić uwagę).',
    '   - remembered: 0–4 konkretne, krótkie punkty z [BIEŻĄCA STRONA], które czytelnik dobrze zapamiętał.',
    '   - missed: 0–4 ważne punkty z [BIEŻĄCA STRONA], o których zapomniał lub które pomylił (pusta tablica [], jeśli nie pominął nic istotnego).',
    '   - mainTakeaway: 1–2 zdania podsumowujące główny wątek [BIEŻĄCA STRONA].',
  ].join('\n');

  const userParts = [
    `Książka: ${input.bookTitle}`,
    input.chapterTitle ? `Rozdział: ${input.chapterTitle}` : null,
    `Numer bieżącej strony/fragmentu: ${input.currentPageNumber}`,
    previous ? `\n[POPRZEDNIA STRONA - TYLKO KONTEKST]\n${previous}` : null,
    `\n[BIEŻĄCA STRONA - PODSTAWA OCENY]\n${current}`,
    next ? `\n[KOLEJNA STRONA - TYLKO KONTEKST]\n${next}` : null,
    hasWrittenAnswer
      ? `\n[ODPOWIEDŹ PISEMNA CZYTELNIKA]\n${input.userAnswer}`
      : null,
    hasAudio
      ? '\n[ODPOWIEDŹ GŁOSOWA CZYTELNIKA]\nZałączono nagranie audio z odpowiedzią czytelnika na pytanie: „Co zapamiętałeś z tej strony?”. Odsłuchaj je, zrób krótką transkrypcję w polu "transcript" i oceń, czy uchwycił główny wątek.'
      : null,
  ].filter(Boolean);

  const userText = userParts.join('\n');

  if (input.audio) {
    return [
      { role: 'system', content: system },
      {
        role: 'user',
        content: [
          { type: 'text', text: userText },
          {
            type: 'file',
            file: {
              filename: input.audio.filename,
              file_data: normalizeAudioDataUrl(input.audio.dataUrl),
            },
          },
        ],
      },
    ];
  }

  return [
    { role: 'system', content: system },
    { role: 'user', content: userText },
  ];
}

async function requestModelRecall(
  apiKey: string,
  model: string,
  messages: GatewayMessage[],
  usedAudio: boolean
): Promise<RecallFeedback> {
  const body: Record<string, unknown> = {
    model,
    messages,
    temperature: 0.2,
    max_tokens: 1200,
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
    signal: AbortSignal.timeout(usedAudio ? 25_000 : 15_000),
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

  const feedback = parseRecallFeedback(rawContent, usedAudio);
  if (!feedback) {
    throw new Error(`Niepoprawny format JSON z modelu (${model}).`);
  }

  return feedback;
}

type RecallActionResult =
  | { ok: true; evaluation: RecallEvaluation }
  | { ok: false; error: string };

export async function evaluatePageRecall(
  input: unknown
): Promise<RecallActionResult> {
  const apiKey = getGatewayApiKey();
  if (!apiKey) {
    return {
      ok: false,
      error: 'Sprawdzanie zapamiętanej treści nie jest włączone.',
    };
  }

  const parsedRequest = RecallRequestSchema.safeParse(input);
  if (!parsedRequest.success) {
    return {
      ok: false,
      error: 'Wpisz odpowiedź lub nagraj głosówkę, aby sprawdzić stronę.',
    };
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      ok: false,
      error: 'Sprawdzanie zapamiętanej treści jest chwilowo niedostępne.',
    };
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user || user.is_anonymous) {
    return { ok: false, error: 'Zaloguj się, aby sprawdzić swoją odpowiedź.' };
  }

  const quota = await claimRequestQuota('quiz', user.id);
  if (quota === 'limited') {
    return {
      ok: false,
      error:
        'Dzienny limit testów został wykorzystany. Spróbuj jutro po północy UTC.',
    };
  }
  if (quota === 'unavailable') {
    return {
      ok: false,
      error: 'Sprawdzanie zapamiętanej treści jest chwilowo niedostępne.',
    };
  }

  const usedAudio = Boolean(parsedRequest.data.audio);
  const messages = buildMessages(parsedRequest.data);
  const candidates = usedAudio ? AUDIO_MODEL_CANDIDATES : TEXT_MODEL_CANDIDATES;

  for (const model of candidates) {
    try {
      const feedback = await requestModelRecall(
        apiKey,
        model,
        messages,
        usedAudio
      );
      return {
        ok: true,
        evaluation: {
          feedback,
          ...(parsedRequest.data.userAnswer
            ? { userAnswer: parsedRequest.data.userAnswer }
            : {}),
          usedAudio,
          model,
        },
      };
    } catch (error) {
      // Keep user text, voice recordings, and provider response bodies out of logs.
      console.warn(
        'Recall evaluation failed',
        model,
        error instanceof Error ? error.name : 'UnknownError'
      );
    }
  }

  return {
    ok: false,
    error: 'Nie udało się ocenić odpowiedzi. Spróbuj ponownie za chwilę.',
  };
}
