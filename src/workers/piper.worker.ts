import createPhonemizer from '@diffusionstudio/piper-wasm/build/piper_phonemize.js';
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';

import {
  PIPER_CACHE,
  piperAssets,
  piperDownloadBytes,
  type PiperMessage,
  type PiperProgress,
  type PiperRequest,
  type PiperResult,
  type PiperVoice,
} from '../lib/piperAssets';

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

async function initialize(
  voice: PiperVoice,
  onProgress?: (progress: PiperProgress) => void
) {
  const assets = piperAssets(self.location.origin, voice);
  const cache = await caches.open(PIPER_CACHE).catch(() => undefined);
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
  const [config, model, ortWasm, phonemizerWasm, phonemizerData] =
    await Promise.all([
      readAsset(cache, assets.voice, (response) => response.json(), onBytes),
      bytes(assets.model),
      bytes(assets.runtime),
      bytes(assets.phonemizer),
      bytes(assets.data),
    ]).finally(() => clearTimeout(updateTimer));
  onProgress?.({ state: 'preparing' });
  env.wasm.numThreads = 1;
  env.wasm.wasmBinary = ortWasm;
  const session = await InferenceSession.create(model, {
    executionProviders: ['wasm'],
  });
  return {
    session,
    config: config as VoiceConfig,
    phonemizerWasm,
    phonemizerData,
  };
}

type VoiceConfig = {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: { noise_scale: number; length_scale: number; noise_w: number };
};

let engine: ReturnType<typeof initialize> | undefined;

function toWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  view.setUint32(0, 0x52494646); // RIFF
  view.setUint32(4, buffer.byteLength - 8, true);
  view.setUint32(8, 0x57415645); // WAVE
  view.setUint32(12, 0x666d7420); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461); // data
  view.setUint32(40, buffer.byteLength - 44, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(
      44 + i * 2,
      Math.max(-32768, Math.min(32767, samples[i] * 32768)),
      true
    );
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function synthesize(text: string, voice: PiperVoice) {
  const { session, config, phonemizerWasm, phonemizerData } = await (engine ??=
    initialize(voice));
  let phonemes: number[] = [];
  const phonemizer = await createPhonemizer({
    wasmBinary: phonemizerWasm,
    getPreloadedPackage: () => phonemizerData,
    print: (line) => {
      phonemes = (JSON.parse(line) as { phoneme_ids: number[] }).phoneme_ids;
    },
  });
  phonemizer.callMain([
    '-l',
    config.espeak.voice,
    '--input',
    JSON.stringify([{ text }]),
    '--espeak_data',
    '/espeak-ng-data',
  ]);
  if (!phonemes.length)
    throw new Error('Lektor nie mógł odczytać tego fragmentu.');
  const { noise_scale, length_scale, noise_w } = config.inference;
  const { output } = await session.run({
    input: new Tensor('int64', phonemes, [1, phonemes.length]),
    input_lengths: new Tensor('int64', [phonemes.length]),
    scales: new Tensor('float32', [noise_scale, length_scale, noise_w]),
  });
  return toWav(output.data as Float32Array, config.audio.sample_rate);
}

self.addEventListener('message', async (event: MessageEvent<PiperRequest>) => {
  const { voice } = event.data;
  try {
    if (event.data.type === 'prepare') {
      await (engine ??= initialize(voice, (progress) => {
        self.postMessage({ progress } satisfies PiperMessage);
      }));
      const ready =
        (await piperDownloadBytes(self.location.origin, voice)) === 0;
      self.postMessage(
        ready
          ? { ready: true }
          : ({
              error:
                'Nie udało się zapisać modelu. Sprawdź, czy przeglądarka ma wolne miejsce i zezwala na zapis danych.',
            } satisfies PiperResult)
      );
      return;
    }
    const audio = await synthesize(event.data.text, voice);
    self.postMessage({ audio } satisfies PiperResult);
  } catch (error) {
    console.error('Piper request failed', error);
    self.postMessage({
      error:
        'Nie udało się uruchomić lokalnego lektora. Sprawdź połączenie z internetem i spróbuj ponownie.',
    } satisfies PiperResult);
  }
});
