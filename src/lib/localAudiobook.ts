import type {
  AudiobookProgress,
  AudiobookWorkerMessage,
  AudiobookWorkerRequest,
  AudiobookWorkerResult,
} from './wilgaAssets';

const MAX_CHUNK_LENGTH = 320;
const speechParts = new RegExp(
  `\\S.{0,${MAX_CHUNK_LENGTH - 1}}(?=\\s|$)|\\S{1,${MAX_CHUNK_LENGTH}}`,
  'gu'
);
const sentences =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('pl', { granularity: 'sentence' })
    : undefined;
const POLISH_ABBREVIATION_END =
  /(?<![\p{L}\p{N}_])(?:np|itd|itp|tzn|tj|dr|prof|mgr|inż|ul|al|św|ks|gen|płk|nr|godz|tel|ok|wg|zob|por|jw|ww|pt|tys|mln|mld|zł|gr|ur|zm|ang|łac)\.$/iu;
const POLISH_INITIAL_END = /(?<![\p{L}\p{N}_])[A-ZĄĆĘŁŃÓŚŹŻ]\.$/u;

function endsWithAbbreviation(segment: string): boolean {
  const trimmed = segment.trimEnd();
  return (
    POLISH_ABBREVIATION_END.test(trimmed) || POLISH_INITIAL_END.test(trimmed)
  );
}

export interface AudiobookTextRange {
  start: number;
  end: number;
}

export interface AudiobookChunk extends AudiobookTextRange {
  text: string;
  position: number;
  pauseMs?: number;
  continues?: boolean;
}

function splitAudiobookText(text: string) {
  let normalized = '';
  const offsets: number[] = [];
  let cursor = 0;
  const appendText = (end: number) => {
    normalized += text.slice(cursor, end);
    for (let index = cursor; index < end; index++) offsets.push(index);
  };

  // Track source offsets even when removing a hyphen at a PDF line break.
  for (const match of text.matchAll(/(?<=\p{L})-\s*\n\s*(?=\p{L})|\s+/gu)) {
    appendText(match.index);
    if (!match[0].startsWith('-')) {
      normalized += ' ';
      offsets.push(match.index);
    }
    cursor = match.index + match[0].length;
  }
  appendText(text.length);

  const rawSegments = sentences
    ? Array.from(sentences.segment(normalized), ({ segment, index }) => ({
        segment,
        index,
      }))
    : [{ segment: normalized, index: 0 }];
  const mergedSegments: Array<{ segment: string; index: number }> = [];
  for (const current of rawSegments) {
    const previous = mergedSegments[mergedSegments.length - 1];
    if (
      previous &&
      endsWithAbbreviation(previous.segment) &&
      !(
        /\b(?:zł|gr|itd|itp)\.$/iu.test(previous.segment.trimEnd()) &&
        /^\p{Lu}/u.test(current.segment)
      )
    ) {
      previous.segment += current.segment;
    } else {
      mergedSegments.push({ ...current });
    }
  }
  return mergedSegments.flatMap(({ segment, index }) =>
    Array.from(segment.trimEnd().matchAll(speechParts), (part) => ({
      text: part[0],
      start: offsets[index + part.index],
      end: offsets[index + part.index + part[0].length - 1] + 1,
    }))
  );
}

export function splitPositionChunks(
  text: string,
  position: number
): AudiobookChunk[] {
  return splitAudiobookText(text)
    .filter((chunk) => /[\p{L}\p{N}]/u.test(chunk.text))
    .map((chunk) => ({ ...chunk, position }));
}

// PDF layout uses two newlines for paragraphs and three after a heading.
// Retain offsets in the original text so taps and highlights agree.
export function playbackChunks(text: string, position: number) {
  const chunks: AudiobookChunk[] = [];
  for (const block of text.matchAll(/([\s\S]+?)(\n{2,}|$)/gu)) {
    const parts = splitPositionChunks(block[1], position);
    for (const part of parts) {
      part.start += block.index;
      part.end += block.index;
      chunks.push(part);
    }
    const last = parts.at(-1);
    if (last && block[2]) last.pauseMs = block[2].length >= 3 ? 180 : 310;
  }
  return chunks;
}

export function joinPageBoundary(last: AudiobookChunk, nextText: string) {
  // Keep the ranges on their own pages. Carry a split word over to the
  // next utterance, and avoid a sentence-ending cadence at a soft break.
  if (
    !/^\p{Ll}/u.test(nextText.trimStart()) ||
    /[.!?…][”»)]?$/u.test(last.text)
  )
    return '';
  const split = last.text.match(/\s(\p{L}+)-$/u);
  if (split) last.text = last.text.slice(0, split.index);
  last.continues = true;
  return split?.[1] ?? '';
}

export async function* audiobookChunks(
  first: number,
  last: number,
  readText: (position: number) => string | Promise<string>,
  signal: AbortSignal
): AsyncGenerator<AudiobookChunk & { isLastInPosition: boolean }> {
  for (let position = first; position <= last; position++) {
    signal.throwIfAborted();
    const text = await readText(position);
    const chunks = splitPositionChunks(text, position);
    for (const [index, chunk] of chunks.entries()) {
      signal.throwIfAborted();
      yield {
        ...chunk,
        isLastInPosition: index === chunks.length - 1,
      };
    }
  }
}

export function createAudiobookWorker() {
  return new Worker(new URL('../workers/wilga.worker.ts', import.meta.url), {
    type: 'module',
  });
}

export async function* bufferAudiobook<T>(
  readClip: () => Promise<T | null>,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  let pending = readClip();
  const queue = [pending];
  const prefetch = () => {
    // The TTS worker handles one request at a time. Keep future clips queued in order.
    pending = pending.then((previous) => {
      signal.throwIfAborted();
      return previous === null ? null : readClip();
    });
    // Playback can stop before taking every prefetched promise from the queue.
    void pending.catch(() => {});
    queue.push(pending);
  };

  prefetch();
  prefetch();
  while (queue.length) {
    const clip = await queue.shift();
    signal.throwIfAborted();
    if (clip == null) return;
    prefetch();
    yield clip;
  }
}

let nextWorkerRequestId = 1;

export function requestAudiobook(
  worker: Worker,
  request: AudiobookWorkerRequest,
  signal: AbortSignal,
  onProgress?: (progress: AudiobookProgress) => void
) {
  const requestId = request.id ?? nextWorkerRequestId++;
  return new Promise<Exclude<AudiobookWorkerResult, { error: string }>>(
    (resolve, reject) => {
      signal.throwIfAborted();
      const listeners = new AbortController();
      const fail = (error: unknown) => {
        listeners.abort();
        reject(error);
      };
      signal.addEventListener('abort', () => fail(signal.reason), {
        signal: listeners.signal,
      });
      worker.addEventListener(
        'error',
        () =>
          fail(
            new Error(
              'Nie udało się uruchomić lokalnego lektora w tej przeglądarce.'
            )
          ),
        { signal: listeners.signal }
      );
      worker.addEventListener(
        'message',
        (event: MessageEvent<AudiobookWorkerMessage>) => {
          if ('progress' in event.data) {
            onProgress?.(event.data.progress);
            return;
          }
          if (event.data.id !== undefined && event.data.id !== requestId) {
            return;
          }
          listeners.abort();
          if ('error' in event.data) reject(new Error(event.data.error));
          else resolve(event.data);
        },
        { signal: listeners.signal }
      );
      worker.postMessage({ ...request, id: requestId });
    }
  );
}
