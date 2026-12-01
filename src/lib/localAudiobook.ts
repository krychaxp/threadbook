import type {
  PiperMessage,
  PiperProgress,
  PiperRequest,
  PiperResult,
} from './piperAssets';

const MAX_CHUNK_LENGTH = 320;
const speechParts = new RegExp(
  `\\S.{0,${MAX_CHUNK_LENGTH - 1}}(?=\\s|$)|\\S{1,${MAX_CHUNK_LENGTH}}`,
  'gu'
);
const sentences =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('pl', { granularity: 'sentence' })
    : undefined;

export interface AudiobookTextRange {
  start: number;
  end: number;
}

export interface AudiobookChunk extends AudiobookTextRange {
  text: string;
  position: number;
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

  const segments = sentences
    ? sentences.segment(normalized)
    : [{ segment: normalized, index: 0 }];
  return Array.from(segments).flatMap(({ segment, index }) =>
    Array.from(segment.trimEnd().matchAll(speechParts), (part) => ({
      text: part[0],
      start: offsets[index + part.index],
      end: offsets[index + part.index + part[0].length - 1] + 1,
    }))
  );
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
    const chunks = splitAudiobookText(text).filter((chunk) =>
      /[\p{L}\p{N}]/u.test(chunk.text)
    );
    for (const [index, chunk] of chunks.entries()) {
      signal.throwIfAborted();
      yield {
        ...chunk,
        position,
        isLastInPosition: index === chunks.length - 1,
      };
    }
  }
}

export function createPiperWorker() {
  return new Worker(new URL('../workers/piper.worker.ts', import.meta.url), {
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
    // Piper handles one request at a time. Keep future clips queued in order.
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

export function requestPiper(
  worker: Worker,
  request: PiperRequest,
  signal: AbortSignal,
  onProgress?: (progress: PiperProgress) => void
) {
  return new Promise<Exclude<PiperResult, { error: string }>>(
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
        (event: MessageEvent<PiperMessage>) => {
          if ('progress' in event.data) {
            onProgress?.(event.data.progress);
            return;
          }
          listeners.abort();
          if ('error' in event.data) reject(new Error(event.data.error));
          else resolve(event.data);
        },
        { signal: listeners.signal }
      );
      worker.postMessage(request);
    }
  );
}
