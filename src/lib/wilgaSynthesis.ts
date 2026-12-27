const ALNUM = /[\p{L}\p{N}]/u;
const TERMINAL_PUNCTUATION = /[.!?…,;:]/u;
const MAX_PEAK = 0.99;
const QUIET_AMPLITUDE = 0.004;

export function ensureTerminalPunctuation(text: string): string {
  const body = text.replace(/[\s\uFEFF]+$/u, '');
  if (!body) return text;
  const words = body.split(/[\s\uFEFF]+/u);
  const last = words[words.length - 1] ?? '';
  let marked: boolean;
  if (ALNUM.test(last)) {
    const stripped = last.replace(/["'”’)\]»]+$/u, '');
    marked =
      stripped.length > 0 && '.!?…,;:'.includes(stripped[stripped.length - 1]);
  } else {
    marked = TERMINAL_PUNCTUATION.test(last);
  }
  return marked ? text : `${body}.`;
}

export function splitOversizedUtterance(text: string): string[] {
  const sentenceParts = text.split(/(?<=[.!?…])\s+/u).filter(Boolean);
  if (sentenceParts.length > 1) return sentenceParts;
  // allow-em-dash
  const clauseParts = text.split(/(?<=[,;:—])\s+/u).filter(Boolean);
  if (clauseParts.length > 1) return clauseParts;
  const words = text.trim().split(/\s+/u).filter(Boolean);
  if (words.length < 2) return [];
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(' '), words.slice(half).join(' ')];
}

export function trimUtteranceSilence(
  samples: Float32Array,
  sampleRate: number
): Float32Array {
  const isAudible = (sample: number) => Math.abs(sample) >= QUIET_AMPLITUDE;
  const firstAudible = samples.findIndex(isAudible);
  if (firstAudible === -1) return samples;

  // Keep a short pause in the WAV so it follows the media playback rate.
  const leadingPadding = Math.round(0.06 * sampleRate);
  const trailingPadding = Math.round(0.12 * sampleRate);
  const lastAudible = samples.findLastIndex(isAudible);
  return samples.subarray(
    Math.max(0, firstAudible - leadingPadding),
    Math.min(samples.length, lastAudible + 1 + trailingPadding)
  );
}

export function concatAudio(
  waves: readonly Float32Array[],
  gapSamples = 0
): Float32Array {
  if (waves.length === 1) return new Float32Array(waves[0]);
  const total =
    waves.reduce((sum, wave) => sum + wave.length, 0) +
    Math.max(0, waves.length - 1) * gapSamples;
  const output = new Float32Array(total);
  let offset = 0;
  for (let i = 0; i < waves.length; i++) {
    if (i > 0) offset += gapSamples;
    output.set(waves[i], offset);
    offset += waves[i].length;
  }
  return output;
}

export function limitAudioPeak(
  samples: Float32Array,
  peak = MAX_PEAK
): Float32Array {
  let loudest = 0;
  for (let i = 0; i < samples.length; i++) {
    const amplitude = Math.abs(samples[i]);
    if (amplitude > loudest) loudest = amplitude;
  }
  if (loudest > peak) {
    const scale = peak / loudest;
    for (let i = 0; i < samples.length; i++) {
      samples[i] *= scale;
    }
  }
  return samples;
}

export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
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
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

// Wilga handles dotted dates, ISO dates, Polish abbreviations and currency.
// Normalize other common print formats before handing them to the model.
export function polishSpeechText(text: string) {
  return text
    .replace(
      /\b(\d{1,2})([./-])(\d{1,2})\2(\d{4})\b(?:\s+roku\b)?/gu,
      (whole, d, _, m, y) => {
        const day = Number(d);
        const month = Number(m);
        if (
          month < 1 ||
          month > 12 ||
          !day ||
          day > new Date(Date.UTC(Number(y), month, 0)).getUTCDate()
        )
          return whole;
        return d + '.' + m + '.' + y;
      }
    )
    .replace(/\b(\d{4}-\d{2}-\d{2})\s+roku\b/gu, '$1')
    .replace(
      /\b\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?=,\d{2}\s*zł(?!\p{L}))/gu,
      (amount) => amount.replace(/\s/gu, '')
    )
    .replace(/\bok\.\s+godz\.(?=\s*\d)/giu, 'około godziny');
}
