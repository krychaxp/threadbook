export const MIN_QUIZ_TEXT_CHARS = 60;
export const MAX_CURRENT_TEXT_CHARS = 5000;
export const MAX_CONTEXT_TEXT_CHARS = 2200;
export const MIN_RECALL_ANSWER_CHARS = 3;
export const MAX_RECALL_ANSWER_CHARS = 3000;
export const MAX_RECORDING_SECONDS = 90;
export const MAX_AUDIO_DATA_URL_CHARS = 1_800_000;

export const AUDIO_DATA_URL_REGEX =
  /^data:audio\/(?:webm|mp4|mpeg|mp3|ogg|wav|aac|x-m4a)(?:;\s*codecs=[^;,]+)?;base64,[A-Za-z0-9+/=]+$/i;

export interface RecallAudioPayload {
  dataUrl: string;
  filename: string;
  durationSec?: number;
}

export interface RecallRequestPayload {
  bookTitle: string;
  chapterTitle?: string;
  currentPageNumber: number;
  currentText: string;
  previousText?: string;
  nextText?: string;
  userAnswer?: string;
  audio?: RecallAudioPayload;
}

export type RecallVerdict = 'strong' | 'partial' | 'missed';

export interface RecallFeedback {
  verdict: RecallVerdict;
  summary: string;
  remembered: string[];
  missed: string[];
  mainTakeaway: string;
  transcript?: string;
}

export interface RecallEvaluation {
  feedback: RecallFeedback;
  userAnswer?: string;
  usedAudio: boolean;
  model: string;
}

function isRecallVerdict(value: unknown): value is RecallVerdict {
  return value === 'strong' || value === 'partial' || value === 'missed';
}

function parseBoundedString(
  value: unknown,
  min: number,
  max: number
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return null;
  return trimmed;
}

function parsePointList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 5) return null;
  const result: string[] = [];
  for (const item of value) {
    const parsed = parseBoundedString(item, 2, 280);
    if (parsed === null) return null;
    result.push(parsed);
  }
  return result;
}

export function parseRecallEvaluation(raw: unknown): RecallEvaluation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;

  if (typeof record.usedAudio !== 'boolean') return null;
  const model = parseBoundedString(record.model, 1, 120);
  if (model === null) return null;

  let userAnswer: string | undefined;
  if (record.userAnswer !== undefined) {
    const parsedAnswer = parseBoundedString(
      record.userAnswer,
      0,
      MAX_RECALL_ANSWER_CHARS
    );
    if (parsedAnswer === null) return null;
    userAnswer = parsedAnswer;
  }

  const fb = record.feedback;
  if (!fb || typeof fb !== 'object' || Array.isArray(fb)) return null;
  const fbRecord = fb as Record<string, unknown>;

  if (!isRecallVerdict(fbRecord.verdict)) return null;
  const summary = parseBoundedString(fbRecord.summary, 5, 700);
  const remembered = parsePointList(fbRecord.remembered);
  const missed = parsePointList(fbRecord.missed);
  const mainTakeaway = parseBoundedString(fbRecord.mainTakeaway, 5, 450);
  if (
    summary === null ||
    remembered === null ||
    missed === null ||
    mainTakeaway === null
  ) {
    return null;
  }

  let transcript: string | undefined;
  if (fbRecord.transcript !== undefined) {
    const parsedTranscript = parseBoundedString(fbRecord.transcript, 0, 2500);
    if (parsedTranscript === null) return null;
    transcript = parsedTranscript;
  }

  return {
    feedback: {
      verdict: fbRecord.verdict,
      summary,
      remembered,
      missed,
      mainTakeaway,
      ...(transcript !== undefined ? { transcript } : {}),
    },
    ...(userAnswer !== undefined ? { userAnswer } : {}),
    usedAudio: record.usedAudio,
    model,
  };
}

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
