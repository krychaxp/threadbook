'use client';

import { Headphones, LoaderCircle, Pause, Play, Square, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  audiobookChunks,
  bufferAudiobook,
  createPiperWorker,
  requestPiper,
  type AudiobookChunk,
} from '../lib/localAudiobook';
import {
  piperDownloadBytes,
  PIPER_VOICES,
  type PiperProgress,
  type PiperVoice,
} from '../lib/piperAssets';
import { Modal } from './Modal';
import { Toast } from './Toast';

type Playback = {
  controller: AbortController;
  player: HTMLAudioElement;
};

type Status =
  | { state: 'idle' | 'done' }
  | { state: 'loading' }
  | { state: 'playing' | 'paused'; position: number }
  | { state: 'error'; message: string };

type Download =
  | PiperProgress
  | { state: 'idle' }
  | { state: 'error'; message: string };

interface LocalAudiobookProps {
  title: string;
  unit: 'Strona' | 'Fragment';
  total: number;
  getPosition: () => number | null;
  readText: (position: number) => string | Promise<string>;
  onHighlight: (chunk: AudiobookChunk | null) => void;
  onPositionComplete: (position: number) => Promise<void> | undefined;
}

const optionClass =
  'min-h-11 rounded-xl border border-zinc-200 px-4 py-2 text-sm font-semibold hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800';
const playbackButtonClass =
  'flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-40 dark:hover:bg-zinc-800';
const voiceIds = Object.keys(PIPER_VOICES) as PiperVoice[];
const modelSizeFormat = new Intl.NumberFormat('pl-PL', {
  maximumFractionDigits: 1,
});
const rates = [0.75, 1, 1.25, 1.5, 2, 3];
const voicePreference = 'threadbook:audiobook-voice:v1';
const ratePreference = 'threadbook:audiobook-rate:v1';

async function readDownloadSizes() {
  const origin = window.location.origin;
  const sizes = await Promise.all(
    voiceIds.map(
      async (voice) => [voice, await piperDownloadBytes(origin, voice)] as const
    )
  );
  return Object.fromEntries(sizes) as Record<PiperVoice, number>;
}

function savePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The preference still applies to the open reader.
  }
}

function setAudioRate(player: HTMLAudioElement, rate: number) {
  player.defaultPlaybackRate = rate;
  player.playbackRate = rate;
}

function play(
  player: HTMLAudioElement,
  signal: AbortSignal,
  audio: Blob,
  onStatus: (state: 'playing' | 'paused') => void
) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(audio);
  const events = new AbortController();

  return new Promise<void>((resolve, reject) => {
    const options = { signal: events.signal };
    player.addEventListener('playing', () => onStatus('playing'), options);
    player.addEventListener(
      'pause',
      () => {
        if (!player.ended) onStatus('paused');
      },
      options
    );
    player.addEventListener('ended', () => resolve(), options);
    player.addEventListener(
      'error',
      () => reject(new Error('Nie udało się odtworzyć nagrania.')),
      options
    );
    signal.addEventListener('abort', () => reject(signal.reason), options);
    player.src = url;
    void player.play().catch((error: unknown) => {
      if (signal.aborted) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError')
        onStatus('paused');
      else reject(error);
    });
  }).finally(() => {
    events.abort();
    URL.revokeObjectURL(url);
  });
}

export function LocalAudiobook({
  title,
  unit,
  total,
  getPosition,
  readText,
  onHighlight,
  onPositionComplete,
}: LocalAudiobookProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [selectedPosition, setSelectedPosition] = useState<number | null>(null);
  const [status, setStatus] = useState<Status>({ state: 'idle' });
  const [progressError, setProgressError] = useState<string | null>(null);
  const playbackRef = useRef<Playback | null>(null);
  const playButtonRef = useRef<HTMLButtonElement>(null);

  const [voice, setVoice] = useState<PiperVoice>('darkman');
  const [downloadSizes, setDownloadSizes] = useState<Record<
    PiperVoice,
    number
  > | null>(null);
  const [rate, setRate] = useState(1);
  const [download, setDownload] = useState<Download>({ state: 'idle' });
  const downloadRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let mounted = true;
    void readDownloadSizes().then((sizes) => {
      if (!mounted) return;
      try {
        const storedVoice = localStorage.getItem(voicePreference);
        if (storedVoice === 'darkman' || storedVoice === 'gosia')
          setVoice(storedVoice);
        const storedRate = Number(localStorage.getItem(ratePreference));
        if (rates.includes(storedRate)) setRate(storedRate);
      } catch {
        // Use the default voice and rate when storage is unavailable.
      }
      setDownloadSizes((current) => current ?? sizes);
    });
    return () => {
      mounted = false;
      playbackRef.current?.controller.abort();
      downloadRef.current?.abort();
    };
  }, []);

  const openPlayer = () => {
    setSelectedPosition(getPosition());
    setOpen(true);
    if (downloadRef.current) return;
    void readDownloadSizes().then((sizes) => {
      if (!downloadRef.current) setDownloadSizes(sizes);
    });
  };

  const downloadPiper = async () => {
    if (downloadRef.current) return;
    const controller = new AbortController();
    downloadRef.current = controller;
    setDownload({ state: 'loading', loadedBytes: 0 });
    let worker: Worker | undefined;
    try {
      worker = createPiperWorker();
      await requestPiper(
        worker,
        { type: 'prepare', voice },
        controller.signal,
        setDownload
      );
      const sizes = await readDownloadSizes();
      controller.signal.throwIfAborted();
      setDownloadSizes(sizes);
      setDownload({ state: 'idle' });
    } catch (error) {
      if (!controller.signal.aborted) {
        setDownload({
          state: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'Nie udało się pobrać modelu.',
        });
      }
    } finally {
      worker?.terminate();
      downloadRef.current = null;
    }
  };

  const cancelDownload = () => {
    downloadRef.current?.abort();
    setDownload({ state: 'idle' });
    void readDownloadSizes().then((sizes) => {
      if (!downloadRef.current) setDownloadSizes(sizes);
    });
  };

  const stop = () => {
    playbackRef.current?.controller.abort();
    playbackRef.current = null;
    setStatus({ state: 'idle' });
    onHighlight(null);
  };

  const start = async (first: number, last: number) => {
    stop();
    setProgressError(null);
    setOpen(false);
    const playback: Playback = {
      controller: new AbortController(),
      player: new Audio(),
    };
    playbackRef.current = playback;
    const {
      player,
      controller: { signal },
    } = playback;
    setAudioRate(player, rate);
    setStatus({ state: 'loading' });
    const chunks = audiobookChunks(first, last, readText, signal);
    const onStatus =
      (chunk: AudiobookChunk) => (state: 'playing' | 'paused') => {
        if (signal.aborted) return;
        setStatus({ state, position: chunk.position });
        onHighlight(chunk);
      };
    try {
      const firstChunk = await chunks.next();
      signal.throwIfAborted();
      if (firstChunk.done) {
        throw new Error(
          unit === 'Strona'
            ? 'Brak tekstu do odczytania. Strony zapisane jako obraz wymagają OCR.'
            : 'Brak tekstu do odczytania.'
        );
      }
      const worker = createPiperWorker();
      signal.addEventListener(
        'abort',
        () => {
          worker.terminate();
          player.pause();
          player.removeAttribute('src');
          player.load();
        },
        { once: true }
      );
      const synthesize = async (
        chunk: Awaited<ReturnType<typeof chunks.next>>
      ) => {
        if (chunk.done) return null;
        const result = await requestPiper(
          worker,
          { type: 'speech', voice, text: chunk.value.text },
          signal
        );
        if (!('audio' in result))
          throw new Error('Lektor nie zwrócił nagrania.');
        return { audio: result.audio, chunk: chunk.value };
      };
      let pendingChunk: Awaited<ReturnType<typeof chunks.next>> | undefined =
        firstChunk;
      const clips = bufferAudiobook(async () => {
        const chunk = pendingChunk ?? (await chunks.next());
        pendingChunk = undefined;
        return synthesize(chunk);
      }, signal);
      for await (const clip of clips) {
        await play(player, signal, clip.audio, onStatus(clip.chunk));
        signal.throwIfAborted();
        if (clip.chunk.isLastInPosition) {
          void onPositionComplete(clip.chunk.position)?.catch(() => {
            setProgressError('Nie udało się zapisać postępu odsłuchu.');
          });
        }
      }
      signal.throwIfAborted();
      setStatus({ state: 'done' });
    } catch (error) {
      if (!signal.aborted) {
        const sizes = await readDownloadSizes();
        if (signal.aborted) return;
        const message =
          error instanceof Error
            ? error.message
            : 'Nie udało się uruchomić lektora.';
        setDownloadSizes(sizes);
        setStatus({ state: 'error', message });
      }
    } finally {
      if (playbackRef.current === playback) {
        playback.controller.abort();
        playbackRef.current = null;
        onHighlight(null);
      }
    }
  };

  const changeRate = (nextRate: number) => {
    const player = playbackRef.current?.player;
    if (player) setAudioRate(player, nextRate);
    setRate(nextRate);
    savePreference(ratePreference, String(nextRate));
  };

  const resume = () => {
    const playback = playbackRef.current;
    if (!playback) return;
    void playback.player.play().catch((error: unknown) => {
      if (
        playback.controller.signal.aborted ||
        (error instanceof DOMException && error.name === 'NotAllowedError')
      )
        return;
      stop();
      const message = 'Nie udało się wznowić odtwarzania.';
      setStatus({ state: 'error', message });
    });
  };

  const togglePlayback = () => {
    switch (status.state) {
      case 'loading':
        return;
      case 'playing':
        playbackRef.current?.player.pause();
        return;
      case 'paused':
        resume();
        return;
      default: {
        const position = getPosition();
        if (position === null) openPlayer();
        else void start(position, position);
      }
    }
  };

  const active =
    status.state === 'loading' ||
    status.state === 'playing' ||
    status.state === 'paused';
  const downloadSize = downloadSizes?.[voice];
  const piperReady = downloadSize === 0;
  const showPlaybackControls = active || (piperReady && total > 0);
  const playbackLabel =
    status.state === 'loading'
      ? 'Przygotowywanie odsłuchu…'
      : status.state === 'playing'
        ? 'Pauza'
        : status.state === 'paused'
          ? 'Wznów odtwarzanie'
          : unit === 'Strona'
            ? 'Przeczytaj tę stronę'
            : 'Przeczytaj ten fragment';
  const PlaybackIcon =
    status.state === 'loading'
      ? LoaderCircle
      : status.state === 'playing'
        ? Pause
        : Play;
  const playbackPosition =
    status.state === 'playing' || status.state === 'paused'
      ? `${unit} ${status.position} z ${total}`
      : undefined;
  const errorMessage =
    status.state === 'error' ? status.message : progressError;
  const downloading =
    download.state === 'loading' || download.state === 'preparing';
  const showDownloadProgress = downloading && !open;
  const downloadStatus =
    download.state === 'preparing'
      ? 'Przygotowywanie lektora Piper…'
      : 'Pobieranie lektora Piper…';
  const progressMax = downloadSize || 1;
  const downloadedBytes =
    download.state === 'loading'
      ? Math.min(download.loadedBytes, progressMax)
      : progressMax;
  const downloadPercent = `${Math.floor((downloadedBytes / progressMax) * 100)}%`;

  return (
    <fieldset className="pointer-events-auto flex shrink-0 items-center gap-1">
      <legend className="sr-only">Odtwarzacz audiobooka</legend>
      <button
        type="button"
        aria-label="Słuchaj książki"
        aria-describedby={
          showDownloadProgress ? `${id}-download-status` : undefined
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        title="Opcje odsłuchu"
        disabled={total === 0 && !active && !downloading}
        onClick={openPlayer}
        className={`pointer-events-auto flex size-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-full border border-zinc-200 bg-white shadow-sm hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 ${active || showDownloadProgress ? 'text-blue-600 dark:text-blue-300' : 'text-zinc-800 dark:text-zinc-100'}`}
      >
        <Headphones
          className={showDownloadProgress ? 'size-4' : 'size-5'}
          aria-hidden="true"
        />
        {showDownloadProgress && (
          <span
            id={`${id}-download-status`}
            className="text-xs leading-none font-semibold tabular-nums"
          >
            <span className="sr-only">{downloadStatus} </span>
            {downloadPercent}
          </span>
        )}
      </button>
      {showPlaybackControls && (
        <div className="flex h-12 items-center rounded-full border border-zinc-200 bg-white p-px text-zinc-800 shadow-sm dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
          <button
            ref={playButtonRef}
            type="button"
            aria-label={playbackLabel}
            aria-describedby={
              playbackPosition ? `${id}-playback-position` : undefined
            }
            aria-disabled={status.state === 'loading'}
            title={playbackLabel}
            onClick={togglePlayback}
            className={playbackButtonClass}
          >
            <PlaybackIcon
              className={
                status.state === 'loading'
                  ? 'size-5 motion-safe:animate-spin'
                  : 'size-5'
              }
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            aria-label="Zatrzymaj"
            title="Zatrzymaj"
            disabled={!active}
            onClick={(event) => {
              if (document.activeElement === event.currentTarget)
                playButtonRef.current?.focus();
              stop();
            }}
            className={playbackButtonClass}
          >
            <Square className="size-4" aria-hidden="true" />
          </button>
          <select
            aria-label="Tempo czytania"
            title="Tempo czytania"
            value={rate}
            onChange={(event) => changeRate(Number(event.target.value))}
            className="h-11 w-15 rounded-full border-l border-zinc-200 bg-transparent pl-1.5 text-xs font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-zinc-700"
          >
            {rates.map((speed) => (
              <option
                className="bg-white dark:bg-zinc-900"
                key={speed}
                value={speed}
              >
                {String(speed).replace('.', ',')}×
              </option>
            ))}
          </select>
          {playbackPosition && (
            <span id={`${id}-playback-position`} className="sr-only">
              {playbackPosition}
            </span>
          )}
        </div>
      )}

      <Modal
        id={id}
        labelledBy={`${id}-title`}
        open={open}
        onClose={() => setOpen(false)}
        label="Słuchaj książki"
      >
        {open && (
          <>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id={`${id}-title`} className="text-lg font-bold">
                  Słuchaj książki
                </h2>
                <p className="text-sm wrap-anywhere text-zinc-500 dark:text-zinc-400">
                  {title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Zamknij odtwarzacz"
                className="flex size-12 shrink-0 items-center justify-center rounded-full hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 dark:hover:bg-zinc-800"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>
            <div className="grid gap-2">
              <fieldset
                className="mb-2 grid grid-cols-2 gap-2"
                disabled={downloading}
              >
                <legend className="mb-2 text-sm font-semibold">
                  Głos lektora
                </legend>
                {voiceIds.map((voiceId) => (
                  <label
                    key={voiceId}
                    htmlFor={`${id}-voice-${voiceId}`}
                    aria-labelledby={`${id}-${voiceId}-label`}
                    className="flex min-h-12 items-center gap-2 rounded-xl border border-zinc-200 px-2.5 py-2 text-sm has-checked:border-blue-600 has-checked:bg-blue-50 dark:border-zinc-700 dark:has-checked:border-blue-400 dark:has-checked:bg-blue-950/50"
                  >
                    <input
                      id={`${id}-voice-${voiceId}`}
                      type="radio"
                      name={`${id}-voice`}
                      value={voiceId}
                      checked={voice === voiceId}
                      onChange={() => {
                        if (playbackRef.current) {
                          setSelectedPosition(getPosition());
                          stop();
                        }
                        setVoice(voiceId);
                        setDownload({ state: 'idle' });
                        savePreference(voicePreference, voiceId);
                      }}
                      className="size-4 shrink-0 accent-blue-600"
                    />
                    <span id={`${id}-${voiceId}-label`} className="min-w-0">
                      <span className="block font-semibold">
                        {PIPER_VOICES[voiceId].label}
                      </span>
                      <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                        {PIPER_VOICES[voiceId].name}
                        {downloadSizes?.[voiceId] === 0 && ' · Pobrany'}
                      </span>
                      <span className="block text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                        Model{' '}
                        {modelSizeFormat.format(
                          PIPER_VOICES[voiceId].modelBytes / 1_000_000
                        )}{' '}
                        MB
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {errorMessage && (
                <p
                  role="alert"
                  className="text-sm text-red-700 dark:text-red-300"
                >
                  {errorMessage}
                </p>
              )}
              {status.state === 'done' && (
                <output className="block text-sm">Odsłuch zakończony.</output>
              )}
              {piperReady ? (
                <>
                  <button
                    type="button"
                    disabled={selectedPosition === null}
                    className={optionClass}
                    onClick={() =>
                      selectedPosition !== null &&
                      void start(selectedPosition, selectedPosition)
                    }
                  >
                    {unit === 'Strona'
                      ? 'Przeczytaj tę stronę'
                      : 'Przeczytaj ten fragment'}
                  </button>
                  {selectedPosition !== null && (
                    <button
                      type="button"
                      className={optionClass}
                      onClick={() => void start(selectedPosition, total)}
                    >
                      {unit === 'Strona'
                        ? 'Słuchaj od tej strony do końca'
                        : 'Słuchaj od tego miejsca do końca'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={total === 0}
                    className={optionClass}
                    onClick={() => void start(1, total)}
                  >
                    Słuchaj całej książki (od początku)
                  </button>
                </>
              ) : downloading ? (
                <>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <output>{downloadStatus}</output>
                    <span aria-hidden="true" className="tabular-nums">
                      {downloadPercent}
                    </span>
                  </div>
                  <progress
                    aria-label="Pobieranie lektora Piper"
                    className="w-full accent-blue-600"
                    max={progressMax}
                    value={downloadedBytes}
                  />
                  <button
                    type="button"
                    className={optionClass}
                    onClick={cancelDownload}
                  >
                    Anuluj pobieranie
                  </button>
                </>
              ) : downloadSize === undefined ? (
                <output className="block text-sm">
                  Sprawdzanie plików lektora…
                </output>
              ) : (
                <>
                  {download.state === 'error' && (
                    <p
                      role="alert"
                      className="text-sm text-red-700 dark:text-red-300"
                    >
                      {download.message}
                    </p>
                  )}
                  <button
                    type="button"
                    className={optionClass}
                    onClick={() => void downloadPiper()}
                  >
                    Pobierz głos {PIPER_VOICES[voice].name} (ok.{' '}
                    {Math.max(1, Math.round(downloadSize / 1_000_000))} MB)
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </Modal>
      <Toast
        toast={
          !open && errorMessage
            ? { id, kind: 'error', text: errorMessage }
            : null
        }
        onDismiss={() => {
          if (status.state === 'error') setStatus({ state: 'idle' });
          else setProgressError(null);
        }}
      />
    </fieldset>
  );
}
