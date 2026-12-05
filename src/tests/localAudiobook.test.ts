import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  boostedAudiobookRate,
  buildAudiobookTimeline,
  isInHoldBoostZone,
  locateTimelinePosition,
  progressForClip,
} from '../lib/audiobookTimeline';
import {
  audiobookChunks,
  bufferAudiobook,
  requestAudiobook,
} from '../lib/localAudiobook';
import {
  DEFAULT_WILGA_VOICE,
  isWilgaVoice,
  WILGA_ASSET_BYTES,
  WILGA_CACHE,
  wilgaAssets,
  wilgaDownloadBytes,
} from '../lib/wilgaAssets';
import {
  concatAudio,
  encodeWav,
  ensureTerminalPunctuation,
  limitAudioPeak,
  splitOversizedUtterance,
  trimUtteranceSilence,
} from '../lib/wilgaSynthesis';

afterEach(() => vi.unstubAllGlobals());

describe('local audiobook', () => {
  it('buffers three clips ahead in order and stops prefetching after cancellation', async () => {
    const controller = new AbortController();
    let position = 0;
    const read = vi.fn(async () => ++position);
    const clips = bufferAudiobook(read, controller.signal);
    await expect(clips.next()).resolves.toMatchObject({ value: 1 });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4));
    await expect(clips.next()).resolves.toMatchObject({ value: 2 });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(5));
    controller.abort();
    await expect(clips.next()).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('keeps book order and skips pages without text', async () => {
    const sections = [
      'Pomijamy.',
      'To pierw-\nsze zdanie. Drugie.',
      '—',
      'Koniec książki.',
    ];
    const readText = vi.fn((position: number) => sections[position - 1]);
    const controller = new AbortController();
    const output = await Array.fromAsync(
      audiobookChunks(2, 4, readText, controller.signal)
    );
    expect(
      output.map(({ text, position, isLastInPosition }) => ({
        text,
        position,
        isLastInPosition,
      }))
    ).toEqual([
      { text: 'To pierwsze zdanie.', position: 2, isLastInPosition: false },
      { text: 'Drugie.', position: 2, isLastInPosition: true },
      { text: 'Koniec książki.', position: 4, isLastInPosition: true },
    ]);
    expect(
      output.map(({ start, end, position }) =>
        sections[position - 1].slice(start, end)
      )
    ).toEqual(['To pierw-\nsze zdanie.', 'Drugie.', 'Koniec książki.']);
    expect(readText.mock.calls).toEqual([[2], [3], [4]]);
  });

  it('keeps Polish abbreviations inside one chunk with exact source offsets', async () => {
    const text =
      'W 1924 roku, ok. godz. 14:30, dr Kowalski przyszedł. Drugie zdanie.';
    const chunks = await Array.fromAsync(
      audiobookChunks(1, 1, () => text, new AbortController().signal)
    );
    expect(chunks.map((chunk) => chunk.text)).toEqual([
      'W 1924 roku, ok. godz. 14:30, dr Kowalski przyszedł.',
      'Drugie zdanie.',
    ]);
    expect(chunks.map(({ start, end }) => text.slice(start, end))).toEqual([
      'W 1924 roku, ok. godz. 14:30, dr Kowalski przyszedł.',
      'Drugie zdanie.',
    ]);
  });

  it('splits long text without dropping words or punctuation', async () => {
    const text = `Co ${'długie słowo '.repeat(90)}znaczy?`;
    const chunks = await Array.fromAsync(
      audiobookChunks(1, 1, () => text, new AbortController().signal)
    );
    const parts = chunks.map((chunk) => chunk.text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 320)).toBe(true);
    expect(parts.join(' ')).toBe(text);
  });

  it('highlights successive occurrences using their own source offsets', async () => {
    const text = '  Tutaj.\n\nTutaj.';
    const chunks = await Array.fromAsync(
      audiobookChunks(1, 1, () => text, new AbortController().signal)
    );
    expect(chunks).toEqual([
      {
        position: 1,
        text: 'Tutaj.',
        start: 2,
        end: 8,
        isLastInPosition: false,
      },
      {
        position: 1,
        text: 'Tutaj.',
        start: 10,
        end: 16,
        isLastInPosition: true,
      },
    ]);
  });

  it('stops reading new pages after cancellation', async () => {
    const readText = vi.fn(() => 'Tekst strony.');
    const controller = new AbortController();
    const chunks = audiobookChunks(1, 3, readText, controller.signal);
    await chunks.next();
    controller.abort();
    await expect(chunks.next()).rejects.toMatchObject({ name: 'AbortError' });
    expect(readText).toHaveBeenCalledTimes(1);
  });
});

describe('Wilga assets and synthesis helpers', () => {
  it('validates known Wilga voices and computes remaining download bytes', async () => {
    expect(isWilgaVoice(DEFAULT_WILGA_VOICE)).toBe(true);
    expect(isWilgaVoice('tomasz')).toBe(true);
    expect(isWilgaVoice('darkman')).toBe(false);
    expect(isWilgaVoice(null)).toBe(false);

    const origin = 'https://threadbook.example';
    const assets = wilgaAssets(origin);
    const cachedUrls = new Set<string>([
      assets.config,
      assets.frontend,
      assets.runtime,
    ]);
    const match = vi.fn(async (url: string, options?: { cacheName?: string }) =>
      options?.cacheName === WILGA_CACHE && cachedUrls.has(url)
        ? new Response('ok')
        : undefined
    );
    vi.stubGlobal('caches', { match });

    await expect(wilgaDownloadBytes(origin)).resolves.toBe(
      WILGA_ASSET_BYTES.model
    );
    cachedUrls.add(assets.model);
    await expect(wilgaDownloadBytes(origin)).resolves.toBe(0);
  });

  it('adds terminal punctuation only when missing and splits oversized utterances', () => {
    expect(ensureTerminalPunctuation('Rozdział 1')).toBe('Rozdział 1.');
    expect(ensureTerminalPunctuation('Czy to działa?')).toBe('Czy to działa?');
    expect(ensureTerminalPunctuation('„Cytat.”')).toBe('„Cytat.”');

    expect(splitOversizedUtterance('Pierwsze zdanie. Drugie zdanie.')).toEqual([
      'Pierwsze zdanie.',
      'Drugie zdanie.',
    ]);
    expect(splitOversizedUtterance('Pierwsza część, druga część')).toEqual([
      'Pierwsza część,',
      'druga część',
    ]);
    expect(splitOversizedUtterance('jeden dwa trzy cztery')).toEqual([
      'jeden dwa',
      'trzy cztery',
    ]);
    expect(splitOversizedUtterance('pojedynczeslowo')).toEqual([]);
  });

  it('shortens quiet edges while preserving speech and pauses inside an utterance', () => {
    const sampleRate = 24_000;
    const samples = new Float32Array(sampleRate * 2).fill(0.001);
    samples.fill(0.05, 7_200, 12_000);
    samples.fill(-0.02, 24_000, 36_000);

    const trimmed = trimUtteranceSilence(samples, sampleRate);

    expect(trimmed).toEqual(samples.subarray(5_760, 38_880));
  });

  it('keeps quiet-only samples and clips with short edges intact', () => {
    const quiet = new Float32Array(24_000).fill(0.001);
    const short = Float32Array.of(0, 0.05, 0, -0.02, 0);

    expect(trimUtteranceSilence(quiet, 24_000)).toBe(quiet);
    expect(trimUtteranceSilence(short, 24_000)).toEqual(short);
  });

  it('limits audio peak, concatenates waves with silence gaps, and encodes 24 kHz WAV', async () => {
    const combined = concatAudio(
      [new Float32Array([0.5, -2.0]), new Float32Array([1.0])],
      2
    );
    expect(combined.length).toBe(5);
    expect(combined[2]).toBe(0);
    expect(combined[3]).toBe(0);

    const limited = limitAudioPeak(combined, 0.99);
    expect(Math.max(...Array.from(limited, Math.abs))).toBeCloseTo(0.99, 5);

    const wav = encodeWav(limited, 24_000);
    expect(wav.type).toBe('audio/wav');
    const view = new DataView(await wav.arrayBuffer());
    expect(view.getUint32(0)).toBe(0x52494646); // RIFF
    expect(view.getUint32(24, true)).toBe(24_000);
    expect(view.getUint32(40, true)).toBe(limited.length * 2);
  });
});

describe('audiobook timeline and hold-to-boost helpers', () => {
  it('maps clip playback and scrubber positions deterministically across chunks', () => {
    const timeline = buildAudiobookTimeline([
      { text: '1234567890' }, // 10 chars -> 0.0..0.25
      { text: '12345678901234567890' }, // 20 chars -> 0.25..0.75
      { text: '1234567890' }, // 10 chars -> 0.75..1.0
    ]);
    expect(timeline.segments).toEqual([
      { startFraction: 0, endFraction: 0.25 },
      { startFraction: 0.25, endFraction: 0.75 },
      { startFraction: 0.75, endFraction: 1 },
    ]);

    expect(progressForClip(timeline, 1, 0.5)).toBeCloseTo(0.5, 5);
    expect(locateTimelinePosition(timeline, 0)).toEqual({
      chunkIndex: 0,
      offsetFraction: 0,
    });
    expect(locateTimelinePosition(timeline, 0.5)).toEqual({
      chunkIndex: 1,
      offsetFraction: 0.5,
    });
    expect(locateTimelinePosition(timeline, 1)).toEqual({
      chunkIndex: 2,
      offsetFraction: 0.95,
    });
  });

  it('computes doubled boost rate capped at 4x and checks right-side hold zone', () => {
    expect(boostedAudiobookRate(0.75)).toBe(2);
    expect(boostedAudiobookRate(1)).toBe(2);
    expect(boostedAudiobookRate(1.25)).toBe(2.5);
    expect(boostedAudiobookRate(1.5)).toBe(3);
    expect(boostedAudiobookRate(2)).toBe(4);
    expect(boostedAudiobookRate(3)).toBe(4);

    expect(isInHoldBoostZone(200, { left: 0, width: 400 })).toBe(false);
    expect(isInHoldBoostZone(259, { left: 0, width: 400 })).toBe(false);
    expect(isInHoldBoostZone(260, { left: 0, width: 400 })).toBe(true);
    expect(isInHoldBoostZone(395, { left: 0, width: 400 })).toBe(true);
    // Centered reader column on ultrawide desktop still resolves right 35% of the page
    expect(isInHoldBoostZone(1300, { left: 944, width: 672 })).toBe(false);
    expect(isInHoldBoostZone(1450, { left: 944, width: 672 })).toBe(true);
  });

  it('ignores stale worker responses with a mismatched request id after seeking', async () => {
    const target = new EventTarget();
    const posted: Array<{ id?: number }> = [];
    const fakeWorker = {
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      postMessage: (msg: { id?: number }) => {
        posted.push(msg);
      },
    } as unknown as Worker;

    const controller = new AbortController();
    const pending = requestAudiobook(
      fakeWorker,
      { type: 'speech', voice: 'dorota', text: 'Drugie zdanie.' },
      controller.signal
    );
    const activeId = posted[0]?.id;
    expect(activeId).toBeTypeOf('number');

    const staleBlob = new Blob(['stale'], { type: 'audio/wav' });
    const freshBlob = new Blob(['fresh'], { type: 'audio/wav' });
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { id: (activeId ?? 0) - 1, audio: staleBlob },
      })
    );
    target.dispatchEvent(
      new MessageEvent('message', {
        data: { id: activeId, audio: freshBlob },
      })
    );

    const result = await pending;
    expect('audio' in result && result.audio).toBe(freshBlob);
  });
});
