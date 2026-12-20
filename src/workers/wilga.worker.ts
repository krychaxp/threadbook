import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';

import {
  WILGA_CACHE,
  wilgaAssets,
  wilgaDownloadBytes,
  type AudiobookProgress,
  type AudiobookWorkerMessage,
  type AudiobookWorkerRequest,
  type AudiobookWorkerResult,
} from '../lib/wilgaAssets';
import {
  concatAudio,
  encodeWav,
  ensureTerminalPunctuation,
  polishSpeechText,
  limitAudioPeak,
  splitOversizedUtterance,
  trimUtteranceSilence,
} from '../lib/wilgaSynthesis';

interface WilgaConfig {
  sample_rate: number;
  voices: string[];
  max_tokens: number;
  max_frames: number;
}

interface WilgaWasmExports {
  memory: WebAssembly.Memory;
  alloc: (length: number) => number;
  free_string: (pointer: number) => void;
  phonemize: (pointer: number, length: number) => number;
  normalize?: (pointer: number, length: number) => number;
}

interface PhonemeResult {
  ids: number[];
  stress: number[];
}

function parseWasmExports(exports: WebAssembly.Exports): WilgaWasmExports {
  const { memory, alloc, free_string, phonemize, normalize } = exports;
  if (
    !(memory instanceof WebAssembly.Memory) ||
    typeof alloc !== 'function' ||
    typeof free_string !== 'function' ||
    typeof phonemize !== 'function'
  ) {
    throw new Error('Nieprawidłowy moduł WebAssembly lektora Wilga.');
  }
  return {
    memory,
    alloc: alloc as (length: number) => number,
    free_string: free_string as (pointer: number) => void,
    phonemize: phonemize as (pointer: number, length: number) => number,
    normalize:
      typeof normalize === 'function'
        ? (normalize as (pointer: number, length: number) => number)
        : undefined,
  };
}

class WilgaFrontend {
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();
  private readonly exports: WilgaWasmExports;

  constructor(exports: WebAssembly.Exports) {
    this.exports = parseWasmExports(exports);
  }

  private callJson(
    fn: (pointer: number, length: number) => number,
    text: string
  ): Record<string, unknown> {
    const { alloc, free_string } = this.exports;
    const bytes = this.encoder.encode(text);
    const pointer = alloc(bytes.length);
    new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(
      bytes
    );
    const outPointer = fn(pointer, bytes.length);
    const view = new Uint8Array(this.exports.memory.buffer, outPointer);
    const nullIndex = view.indexOf(0);
    const json = this.decoder.decode(
      nullIndex >= 0 ? view.subarray(0, nullIndex) : view
    );
    free_string(outPointer);
    return JSON.parse(json) as Record<string, unknown>;
  }

  normalize(text: string): string {
    if (!this.exports.normalize) return text;
    const result = this.callJson(this.exports.normalize, text);
    return typeof result.text === 'string' ? result.text : text;
  }

  phonemize(text: string): PhonemeResult | null {
    const result = this.callJson(this.exports.phonemize, text);
    if (typeof result.error === 'string') {
      if (result.error.includes('nothing to pronounce')) return null;
      throw new Error(result.error);
    }
    if (!Array.isArray(result.ids) || !Array.isArray(result.stress)) {
      throw new Error('Nieprawidłowy wynik analizy tekstu.');
    }
    return {
      ids: result.ids as number[],
      stress: result.stress as number[],
    };
  }
}

async function readAsset<T>(
  cache: Cache | undefined,
  url: string,
  read: (response: Response) => Promise<T>,
  onBytes?: (bytes: number) => void
) {
  const cached = await cache?.match(url).catch(() => undefined);
  if (cached) return read(cached);
  if (!onBytes) throw new Error('Brakuje pobranych plików lektora.');
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error('Nie udało się pobrać plików lektora.');
  }
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        onBytes(chunk.byteLength);
        controller.enqueue(chunk);
      },
    })
  );
  const tracked = new Response(body);
  const saved = cache?.put(url, tracked.clone()).catch(() => {});
  const [data] = await Promise.all([read(tracked), saved]);
  return data;
}

async function initialize(onProgress?: (progress: AudiobookProgress) => void) {
  const assets = wilgaAssets(self.location.origin);
  const cache = await caches.open(WILGA_CACHE).catch(() => undefined);
  let loadedBytes = 0;
  let updateTimer: ReturnType<typeof setTimeout> | undefined;
  const onBytes =
    onProgress &&
    ((bytes: number) => {
      loadedBytes += bytes;
      updateTimer ??= setTimeout(() => {
        updateTimer = undefined;
        onProgress({ state: 'loading', loadedBytes });
      }, 100);
    });
  const bytes = async (url: string) =>
    readAsset(cache, url, (response) => response.arrayBuffer(), onBytes);
  const [config, model, frontendWasm, ortWasm] = await Promise.all([
    readAsset(cache, assets.config, (response) => response.json(), onBytes),
    bytes(assets.model),
    bytes(assets.frontend),
    bytes(assets.runtime),
  ]).finally(() => clearTimeout(updateTimer));
  onProgress?.({ state: 'preparing' });
  env.wasm.numThreads = 1;
  env.wasm.wasmBinary = ortWasm;
  const [{ instance }, session] = await Promise.all([
    WebAssembly.instantiate(frontendWasm, {}),
    InferenceSession.create(model, { executionProviders: ['wasm'] }),
  ]);
  return {
    session,
    config: config as WilgaConfig,
    frontend: new WilgaFrontend(instance.exports),
  };
}

let engine: ReturnType<typeof initialize> | undefined;

function getEngine(onProgress?: (progress: AudiobookProgress) => void) {
  if (!engine) {
    engine = initialize(onProgress).catch((error: unknown) => {
      engine = undefined;
      throw error;
    });
  }
  return engine;
}

async function synthesizeUtterance(
  session: InferenceSession,
  config: WilgaConfig,
  phones: PhonemeResult,
  voiceIndex: number
): Promise<Float32Array | null> {
  const count = phones.ids.length;
  const feeds: Record<string, Tensor> = {
    tokens: new Tensor('int64', BigInt64Array.from(phones.ids, BigInt), [
      1,
      count,
    ]),
    stress: new Tensor('int64', BigInt64Array.from(phones.stress, BigInt), [
      1,
      count,
    ]),
    voice: new Tensor('int64', BigInt64Array.from([BigInt(voiceIndex)]), [1]),
    speed: new Tensor('float32', Float32Array.from([1]), [1]),
    pitch_shift: new Tensor('float32', Float32Array.from([0]), [1]),
    pitch_range: new Tensor('float32', Float32Array.from([1]), [1]),
  };
  if (session.inputNames.includes('express')) {
    feeds.express = new Tensor('float32', new Float32Array(2), [1, 2]);
  }
  const output = await session.run(feeds);
  const durations = output.durations?.data;
  if (durations instanceof BigInt64Array || durations instanceof Int32Array) {
    let frames = 0;
    for (const duration of durations) frames += Number(duration);
    if (frames > config.max_frames) return null;
  }
  const audioData = output.audio?.data;
  if (!(audioData instanceof Float32Array)) {
    throw new Error('Lektor nie zwrócił poprawnego nagrania.');
  }
  return new Float32Array(audioData);
}

async function synthesize({
  text,
  voice,
  pauseMs = 0,
  continues,
}: Extract<AudiobookWorkerRequest, { type: 'speech' }>) {
  const { session, config, frontend } = await getEngine();
  const voiceIndex = config.voices.indexOf(voice);
  if (voiceIndex < 0) {
    throw new Error('Wybrany głos lektora jest niedostępny.');
  }
  const body = frontend.normalize(polishSpeechText(text));
  const normalized = continues
    ? body.trimEnd().replace(/[,;:]?$/u, ',')
    : ensureTerminalPunctuation(body);
  const tokenLimit = Math.max(1, config.max_tokens - 12);
  const waves: Float32Array[] = [];

  const readPiece = async (piece: string): Promise<void> => {
    const phones = frontend.phonemize(piece);
    if (!phones || !phones.ids.length) return;
    if (phones.ids.length <= tokenLimit) {
      const audio = await synthesizeUtterance(
        session,
        config,
        phones,
        voiceIndex
      );
      if (audio) {
        waves.push(trimUtteranceSilence(audio, config.sample_rate));
        return;
      }
    }
    const parts = splitOversizedUtterance(piece);
    if (!parts.length) {
      throw new Error('Lektor nie mógł odczytać tego fragmentu.');
    }
    for (const part of parts) {
      await readPiece(part);
    }
  };

  await readPiece(normalized);
  if (!waves.length) {
    throw new Error('Lektor nie mógł odczytać tego fragmentu.');
  }
  const gapSamples = Math.round(0.08 * config.sample_rate);
  if (pauseMs)
    waves.push(
      new Float32Array(Math.round((config.sample_rate * pauseMs) / 1000))
    );
  const combined = limitAudioPeak(concatAudio(waves, gapSamples));
  return encodeWav(combined, config.sample_rate);
}

let latestSpeechRequestId: number | undefined;
let workerQueue: Promise<void> = Promise.resolve();

self.addEventListener(
  'message',
  (event: MessageEvent<AudiobookWorkerRequest>) => {
    const request = event.data;
    const requestId = request.id;
    if (request.type === 'speech' && requestId !== undefined) {
      latestSpeechRequestId = requestId;
    }
    workerQueue = workerQueue.then(async () => {
      if (
        request.type === 'speech' &&
        requestId !== undefined &&
        latestSpeechRequestId !== undefined &&
        requestId !== latestSpeechRequestId
      ) {
        return;
      }
      try {
        if (request.type === 'prepare') {
          await getEngine((progress) => {
            self.postMessage({ progress } satisfies AudiobookWorkerMessage);
          });
          const ready = (await wilgaDownloadBytes(self.location.origin)) === 0;
          self.postMessage(
            ready
              ? ({ id: requestId, ready: true } satisfies AudiobookWorkerResult)
              : ({
                  id: requestId,
                  error:
                    'Nie udało się zapisać modelu. Sprawdź, czy przeglądarka ma wolne miejsce i zezwala na zapis danych.',
                } satisfies AudiobookWorkerResult)
          );
          return;
        }
        const audio = await synthesize(request);
        self.postMessage({
          id: requestId,
          audio,
        } satisfies AudiobookWorkerResult);
      } catch (error) {
        console.error('Wilga request failed', error);
        self.postMessage({
          id: requestId,
          error:
            'Nie udało się uruchomić lokalnego lektora. Sprawdź połączenie z internetem i spróbuj ponownie.',
        } satisfies AudiobookWorkerResult);
      }
    });
  }
);
