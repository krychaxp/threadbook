import { z } from 'zod';

export const MIN_QUIZ_TEXT_CHARS = 60;
export const MAX_CURRENT_TEXT_CHARS = 5000;
export const MAX_CONTEXT_TEXT_CHARS = 2200;

export const QuizRequestSchema = z.object({
  bookTitle: z.string().trim().min(1).max(200),
  chapterTitle: z.string().trim().max(200).optional(),
  currentPageNumber: z.number().int().min(1),
  currentText: z.string().trim().min(MIN_QUIZ_TEXT_CHARS).max(12000),
  previousText: z.string().trim().max(8000).optional(),
  nextText: z.string().trim().max(8000).optional(),
});

export type QuizRequestPayload = z.infer<typeof QuizRequestSchema>;

export const QuizQuestionSchema = z.object({
  question: z.string().trim().min(5).max(500),
  options: z.tuple([
    z.string().trim().min(1).max(300),
    z.string().trim().min(1).max(300),
    z.string().trim().min(1).max(300),
    z.string().trim().min(1).max(300),
  ]),
  correctIndex: z.union([
    z.literal(0),
    z.literal(1),
    z.literal(2),
    z.literal(3),
  ]),
  explanation: z.string().trim().min(3).max(500),
});

export type QuizQuestion = z.infer<typeof QuizQuestionSchema>;

export const QuizResponseSchema = z.object({
  questions: z.array(QuizQuestionSchema).min(2).max(4),
});

export interface GeneratedQuiz {
  questions: QuizQuestion[];
  model: string;
}

export function normalizeTextForQuiz(raw: string, maxChars: number): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return normalized.slice(0, maxChars).trimEnd() + '…';
}
