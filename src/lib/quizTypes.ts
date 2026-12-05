import { z } from 'zod';

export const MIN_QUIZ_TEXT_CHARS = 60;
export const MAX_CURRENT_TEXT_CHARS = 5000;
export const MAX_CONTEXT_TEXT_CHARS = 2200;
export const MIN_RECALL_ANSWER_CHARS = 3;
export const MAX_RECALL_ANSWER_CHARS = 3000;
export const MAX_RECORDING_SECONDS = 90;
export const MAX_AUDIO_DATA_URL_CHARS = 1_800_000;

export const AUDIO_DATA_URL_REGEX =
  /^data:audio\/(?:webm|mp4|mpeg|mp3|ogg|wav|aac|x-m4a)(?:;\s*codecs=[^;,]+)?;base64,[A-Za-z0-9+/=]+$/i;

export const RecallAudioSchema = z.object({
  dataUrl: z
    .string()
    .min(32)
    .max(MAX_AUDIO_DATA_URL_CHARS)
    .regex(AUDIO_DATA_URL_REGEX, 'Nieobsługiwany format nagrania audio.'),
  filename: z.string().trim().min(1).max(64),
  durationSec: z
    .number()
    .min(0)
    .max(MAX_RECORDING_SECONDS + 5)
    .optional(),
});

export type RecallAudioPayload = z.infer<typeof RecallAudioSchema>;

export const RecallRequestSchema = z
  .object({
    bookTitle: z.string().trim().min(1).max(200),
    chapterTitle: z.string().trim().max(200).optional(),
    currentPageNumber: z.number().int().min(1),
    currentText: z.string().trim().min(MIN_QUIZ_TEXT_CHARS).max(12000),
    previousText: z.string().trim().max(8000).optional(),
    nextText: z.string().trim().max(8000).optional(),
    userAnswer: z.string().trim().max(MAX_RECALL_ANSWER_CHARS).optional(),
    audio: RecallAudioSchema.optional(),
  })
  .refine(
    (data) =>
      (data.userAnswer !== undefined &&
        data.userAnswer.length >= MIN_RECALL_ANSWER_CHARS) ||
      data.audio !== undefined,
    {
      message: 'Wpisz odpowiedź lub nagraj głosówkę.',
    }
  );

export type RecallRequestPayload = z.infer<typeof RecallRequestSchema>;

export const RecallVerdictSchema = z.enum(['strong', 'partial', 'missed']);

export type RecallVerdict = z.infer<typeof RecallVerdictSchema>;

export const RecallFeedbackSchema = z.object({
  verdict: RecallVerdictSchema,
  summary: z.string().trim().min(5).max(700),
  remembered: z.array(z.string().trim().min(2).max(280)).max(5),
  missed: z.array(z.string().trim().min(2).max(280)).max(5),
  mainTakeaway: z.string().trim().min(5).max(450),
  transcript: z.string().trim().max(2500).optional(),
});

export type RecallFeedback = z.infer<typeof RecallFeedbackSchema>;

export const RecallEvaluationSchema = z.object({
  feedback: RecallFeedbackSchema,
  userAnswer: z.string().trim().max(MAX_RECALL_ANSWER_CHARS).optional(),
  usedAudio: z.boolean(),
  model: z.string().trim().min(1).max(120),
});

export type RecallEvaluation = z.infer<typeof RecallEvaluationSchema>;

export function normalizeTextForQuiz(raw: string, maxChars: number): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return normalized.slice(0, maxChars).trimEnd() + '…';
}

export function normalizeAudioDataUrl(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl;
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const match = header.match(
    /^data:(audio\/(?:webm|mp4|mpeg|mp3|ogg|wav|aac|x-m4a))(?:;\s*codecs=[^;,]+)?;base64$/i
  );
  if (!match) return dataUrl;
  const normalizedMime =
    match[1].toLowerCase() === 'audio/mp3'
      ? 'audio/mpeg'
      : match[1].toLowerCase() === 'audio/x-m4a'
        ? 'audio/mp4'
        : match[1].toLowerCase();
  return `data:${normalizedMime};base64,${base64}`;
}
