export const WILGA_CACHE = 'threadbook-wilga-v1';

export const WILGA_REVISION = '21dc156d4550354d88b2d47da02da6f18b86a87c';

export const WILGA_VOICES = {
  dorota: {
    name: 'Dorota',
    label: 'Żeński · dojrzały',
  },
  marta: {
    name: 'Marta',
    label: 'Żeński · ciepły',
  },
  zosia: {
    name: 'Zosia',
    label: 'Żeński · młody',
  },
  nela: {
    name: 'Nela',
    label: 'Żeński · spokojny',
  },
  tomasz: {
    name: 'Tomasz',
    label: 'Męski · baryton',
  },
  kuba: {
    name: 'Kuba',
    label: 'Męski · młody',
  },
  jerzy: {
    name: 'Jerzy',
    label: 'Męski · starszy',
  },
} as const;

export type WilgaVoice = keyof typeof WILGA_VOICES;

export const DEFAULT_WILGA_VOICE: WilgaVoice = 'dorota';

export function isWilgaVoice(value: string | null): value is WilgaVoice {
  return value !== null && Object.hasOwn(WILGA_VOICES, value);
}

const wilgaRoot = `https://huggingface.co/lion-ai/wilga/resolve/${WILGA_REVISION}`;

export const WILGA_ASSET_BYTES = {
  model: 24_195_735,
  config: 1_034,
  frontend: 4_290_410,
  runtime: 12_361_745,
} as const;

export function wilgaAssets(origin: string) {
  return {
    model: `${wilgaRoot}/pl/model.onnx`,
    config: `${wilgaRoot}/pl/config.json`,
    frontend: `${wilgaRoot}/web/wilga_pl.wasm`,
    runtime: new URL(
      '/audiobook-runtime/v1/ort-wasm-simd-threaded.wasm',
      origin
    ).href,
  };
}

export async function wilgaDownloadBytes(origin: string) {
  const assets = wilgaAssets(origin);
  const keys = Object.keys(
    WILGA_ASSET_BYTES
  ) as (keyof typeof WILGA_ASSET_BYTES)[];
  try {
    const missingSizes = await Promise.all(
      keys.map(async (key) => {
        const cached = await caches.match(assets[key], {
          cacheName: WILGA_CACHE,
        });
        return cached ? 0 : WILGA_ASSET_BYTES[key];
      })
    );
    return missingSizes.reduce<number>((sum, bytes) => sum + bytes, 0);
  } catch {
    return Object.values(WILGA_ASSET_BYTES).reduce<number>(
      (sum, bytes) => sum + bytes,
      0
    );
  }
}

export type AudiobookWorkerRequest =
  | { type: 'prepare'; id?: number }
  | {
      type: 'speech';
      id?: number;
      voice: WilgaVoice;
      text: string;
      pauseMs?: number;
      continues?: boolean;
    };

export type AudiobookProgress =
  | { state: 'loading'; loadedBytes: number }
  | { state: 'preparing' };

export type AudiobookWorkerResult =
  | { id?: number; audio: Blob }
  | { id?: number; ready: true }
  | { id?: number; error: string };

export type AudiobookWorkerMessage =
  | AudiobookWorkerResult
  | { progress: AudiobookProgress };
