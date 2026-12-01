export const PIPER_CACHE = 'threadbook-piper-v1';

export const PIPER_VOICES = {
  darkman: {
    name: 'Darkman',
    label: 'Męski',
    modelBytes: 63_221_984,
    configBytes: 6133,
  },
  gosia: {
    name: 'Gosia',
    label: 'Żeński',
    modelBytes: 63_221_984,
    configBytes: 6131,
  },
} as const;
export type PiperVoice = keyof typeof PIPER_VOICES;

const voicesRoot =
  'https://huggingface.co/rhasspy/piper-voices/resolve/5ec43b186ef915a195d3ddbcfd9916e76c503c3f/pl/pl_PL';

export function piperAssets(origin: string, voice: PiperVoice = 'darkman') {
  const model = `${voicesRoot}/${voice}/medium/pl_PL-${voice}-medium.onnx`;
  return {
    model,
    voice: model + '.json',
    runtime: new URL('/piper-runtime/v1/ort-wasm-simd-threaded.wasm', origin)
      .href,
    phonemizer: new URL('/piper-runtime/v1/piper_phonemize.wasm', origin).href,
    data: new URL('/piper-runtime/v1/piper_phonemize.data', origin).href,
  };
}

export async function piperDownloadBytes(origin: string, voice: PiperVoice) {
  // Decoded sizes of the pinned models and the shared v1 runtime files.
  const sizes = {
    model: PIPER_VOICES[voice].modelBytes,
    voice: PIPER_VOICES[voice].configBytes,
    runtime: 12_361_745,
    phonemizer: 635_212,
    data: 18_077_249,
  };
  const assets = piperAssets(origin, voice);
  const keys = Object.keys(sizes) as (keyof typeof sizes)[];
  try {
    const missingSizes = await Promise.all(
      keys.map(async (key) => {
        const cached = await caches.match(assets[key], {
          cacheName: PIPER_CACHE,
        });
        return cached ? 0 : sizes[key];
      })
    );
    return missingSizes.reduce((sum, bytes) => sum + bytes, 0);
  } catch {
    return Object.values(sizes).reduce((sum, bytes) => sum + bytes, 0);
  }
}

export type PiperRequest =
  | { type: 'prepare'; voice: PiperVoice }
  | { type: 'speech'; voice: PiperVoice; text: string };
export type PiperProgress =
  | { state: 'loading'; loadedBytes: number }
  | { state: 'preparing' };
export type PiperResult = { audio: Blob } | { ready: true } | { error: string };
export type PiperMessage = PiperResult | { progress: PiperProgress };
