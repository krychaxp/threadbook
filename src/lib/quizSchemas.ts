import { z } from 'zod';
import {
  AUDIO_DATA_URL_REGEX,
  MAX_AUDIO_DATA_URL_CHARS,
  MAX_RECALL_ANSWER_CHARS,
  MAX_RECORDING_SECONDS,
  MIN_QUIZ_TEXT_CHARS,
  MIN_RECALL_ANSWER_CHARS,
} from './quizTypes';

const RecallAudioSchema = z.object({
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

const RecallVerdictSchema = z.enum(['strong', 'partial', 'missed']);

export const RecallFeedbackSchema = z.object({
  verdict: RecallVerdictSchema,
  summary: z.string().trim().min(5).max(700),
  remembered: z.array(z.string().trim().min(2).max(280)).max(5),
  missed: z.array(z.string().trim().min(2).max(280)).max(5),
  mainTakeaway: z.string().trim().min(5).max(450),
  transcript: z.string().trim().max(2500).optional(),
});
