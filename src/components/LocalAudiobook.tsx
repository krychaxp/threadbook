'use client';

import {
  FastForward,
  Headphones,
  LoaderCircle,
  Lock,
  Pause,
  Play,
  Square,
  X,
} from 'lucide-react';
import {
  type Ref,
  useImperativeHandle,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import {
  boostedAudiobookRate,
  buildAudiobookTimeline,
  clampFraction,
  isInHoldBoostZone,
  locateTimelinePosition,
  progressForClip,
  type AudiobookTimeline,
} from '../lib/audiobookTimeline';
import {
  bufferAudiobook,
  createAudiobookWorker,
  requestAudiobook,
  playbackChunks,
  joinPageBoundary,
  type AudiobookChunk,
} from '../lib/localAudiobook';
import {
  DEFAULT_WILGA_VOICE,
  isWilgaVoice,
  WILGA_VOICES,
  wilgaDownloadBytes,
  type AudiobookProgress,
  type WilgaVoice,
} from '../lib/wilgaAssets';
import {
  listeningKey,
  readListeningPoint,
  saveListeningPoint,
  type ListeningPoint,
} from '../db/audiobookResume';
import { AudiobookScrubber } from './AudiobookScrubber';
import { Modal } from './Modal';
import { Toast } from './Toast';

type PendingSeek = {
  chunkIndex: number;
  offsetFraction: number;
};

type ActivePageSnapshot = {
  position: number;
  chunks: AudiobookChunk[];
  timeline: AudiobookTimeline;
};

type LiveClip = {
  position: number;
  chunkIndex: number;
};

type PreparedPage = {
  position: number;
  chunks: AudiobookChunk[];
  timeline: AudiobookTimeline;
  clipCache: Map<number, Blob>;
};

export type AudiobookControls = {
  goToPage: (position: number | null) => void;
  readAt: (position: number, offset: number) => void;
};

type Playback = {
  position: number;
  continuous: boolean;
  controller: AbortController;
  player: HTMLAudioElement;
};

type SpeedBoost = 'held' | 'held-touch' | 'locked' | null;

type Status =
  | { state: 'idle' | 'done' }
  | { state: 'loading' }
  | { state: 'playing' | 'paused'; position: number }
  | { state: 'error'; message: string };

type Download =
  | AudiobookProgress
  | { state: 'idle' }
  | { state: 'error'; message: string };

interface LocalAudiobookProps {
  ref?: Ref<AudiobookControls>;
  bookId?: string;
  title: string;
  unit: 'Strona' | 'Fragment';
  total: number;
  getPosition: () => number | null;
  readText: (position: number) => string | Promise<string>;
  onHighlight: (chunk: AudiobookChunk | null) => void;
  onPositionComplete: (position: number) => Promise<void> | undefined;
  onActiveChange?: (active: boolean) => void;
}

const optionClass =
  'min-h-11 rounded-xl border border-zinc-200 px-4 py-2 text-sm font-semibold hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800';
const playbackButtonClass =
  'flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-40 dark:hover:bg-zinc-800';
const voiceIds = Object.keys(WILGA_VOICES) as WilgaVoice[];
const rates = [0.75, 1, 1.25, 1.5, 2, 3];
const voicePreference = 'threadbook:audiobook-voice:v1';
const ratePreference = 'threadbook:audiobook-rate:v1';
const HOLD_BOOST_DELAY_MS = 250;
const LOCK_BOOST_SWIPE_PX = 44;
const speedBoostClass =
  'fixed top-[calc(env(safe-area-inset-top,0px)+5.5rem)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-zinc-900/90 px-3.5 py-1.5 text-xs font-bold text-white tabular-nums shadow-lg dark:bg-zinc-100/95 dark:text-zinc-900';

function readDownloadSize() {
  return wilgaDownloadBytes(window.location.origin);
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

function playClip(
  player: HTMLAudioElement,
  signal: AbortSignal,
  audio: Blob,
  options: {
    offsetFraction: number;
    autoPlay: boolean;
    onLoaded?: () => void;
    onStatus: (state: 'playing' | 'paused') => void;
    onProgress?: (clipFraction: number) => void;
  }
) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(audio);
  const events = new AbortController();
  let appliedOffset = options.offsetFraction <= 0;
  let notifiedLoaded = false;

  const markLoaded = () => {
    if (notifiedLoaded) return;
    notifiedLoaded = true;
    options.onLoaded?.();
  };

  const applyOffset = () => {
    if (
      !appliedOffset &&
      Number.isFinite(player.duration) &&
      player.duration > 0
    ) {
      appliedOffset = true;
      const targetTime = Math.min(
        player.duration * 0.99,
        options.offsetFraction * player.duration
      );
      player.currentTime = targetTime;
      options.onProgress?.(targetTime / player.duration);
    }
  };

  return new Promise<void>((resolve, reject) => {
    const listenerOptions = { signal: events.signal };
    player.addEventListener(
      'loadedmetadata',
      () => {
        applyOffset();
        markLoaded();
      },
      listenerOptions
    );
    player.addEventListener(
      'playing',
      () => {
        if (player.paused) return;
        applyOffset();
        markLoaded();
        options.onStatus('playing');
      },
      listenerOptions
    );
    player.addEventListener(
      'pause',
      () => {
        if (!player.ended && player.paused) options.onStatus('paused');
      },
      listenerOptions
    );
    player.addEventListener(
      'ended',
      () => {
        options.onProgress?.(1);
        resolve();
      },
      listenerOptions
    );
    player.addEventListener(
      'error',
      () => reject(new Error('Nie udało się odtworzyć nagrania.')),
      listenerOptions
    );
    signal.addEventListener(
      'abort',
      () => reject(signal.reason),
      listenerOptions
    );
    player.src = url;
    if (options.autoPlay) {
      void player.play().catch((error: unknown) => {
        if (signal.aborted) return;
        if (error instanceof DOMException && error.name === 'NotAllowedError')
          options.onStatus('paused');
        else reject(error);
      });
    } else {
      player.load();
      options.onStatus('paused');
    }
  }).finally(() => {
    events.abort();
    player.pause();
    URL.revokeObjectURL(url);
  });
}

export function LocalAudiobook({
  ref,
  bookId,
  title,
  unit,
  total,
  getPosition,
  readText,
  onHighlight,
  onPositionComplete,
  onActiveChange,
}: LocalAudiobookProps) {
  const id = useId();
  const storageKey = bookId ? listeningKey(bookId) : null;
  const [savedPoint, setSaved] = useState<ListeningPoint | null>(() =>
    storageKey ? readListeningPoint(storageKey, Number.MAX_SAFE_INTEGER) : null
  );
  const saved = savedPoint && savedPoint.position <= total ? savedPoint : null;
  const [skipped, setSkipped] = useState<string | null>(null);

  const remember = (point: ListeningPoint | null) => {
    if (!storageKey) return;
    saveListeningPoint(storageKey, point);
    setSaved(point);
  };
  const [open, setOpen] = useState(false);
  const [selectedPosition, setSelectedPosition] = useState<number | null>(null);
  const [status, setStatus] = useState<Status>({ state: 'idle' });
  const [progressError, setProgressError] = useState<string | null>(null);
  const playbackRef = useRef<Playback | null>(null);
  const activePageRef = useRef<ActivePageSnapshot | null>(null);
  const liveClipRef = useRef<LiveClip | null>(null);
  const desiredPlayingRef = useRef(false);
  const seekControllerRef = useRef<AbortController | null>(null);
  const pendingSeekRef = useRef<PendingSeek | null>(null);
  const scrubbingRef = useRef(false);
  const wasPlayingBeforeScrubRef = useRef(false);
  const lastHighlightRef = useRef<AudiobookChunk | null>(null);
  const playButtonRef = useRef<HTMLButtonElement>(null);
  const controlsRef = useRef<HTMLFieldSetElement>(null);

  const [voice, setVoice] = useState<WilgaVoice>(DEFAULT_WILGA_VOICE);
  const [downloadSize, setDownloadSize] = useState<number | null>(null);
  const [rate, setRate] = useState(1);
  const rateRef = useRef(1);
  const [speedBoost, setSpeedBoost] = useState<SpeedBoost>(null);
  const speedBoostRef = useRef<SpeedBoost>(null);
  const [download, setDownload] = useState<Download>({ state: 'idle' });
  const downloadRef = useRef<AbortController | null>(null);

  const [scrubberPage, setScrubberPage] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [scrubProgress, setScrubProgress] = useState<number | null>(null);
  const lastReportedPercentRef = useRef(-1);
  const scrubberFillRef = useRef<HTMLDivElement>(null);
  const scrubberThumbRef = useRef<HTMLDivElement>(null);

  const updateProgressVisual = useCallback(
    (nextProgress: number, syncState: boolean) => {
      const clamped = clampFraction(nextProgress);
      if (scrubberFillRef.current) {
        scrubberFillRef.current.style.transform = `scaleX(${clamped})`;
      }
      if (scrubberThumbRef.current) {
        scrubberThumbRef.current.style.left = `${clamped * 100}%`;
      }
      const roundedPercent = Math.round(clamped * 100);
      if (syncState || roundedPercent !== lastReportedPercentRef.current) {
        lastReportedPercentRef.current = roundedPercent;
        setProgress(clamped);
      }
    },
    []
  );

  useEffect(() => {
    rateRef.current = rate;
  }, [rate]);

  const changeSpeedBoost = useCallback((boost: SpeedBoost) => {
    if (speedBoostRef.current === boost) return;
    speedBoostRef.current = boost;
    setSpeedBoost(boost);
    const player = playbackRef.current?.player;
    if (player) {
      const baseRate = rateRef.current;
      setAudioRate(
        player,
        boost === null ? baseRate : boostedAudiobookRate(baseRate)
      );
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void readDownloadSize().then((size) => {
      if (!mounted) return;
      try {
        const storedVoice = localStorage.getItem(voicePreference);
        if (isWilgaVoice(storedVoice)) setVoice(storedVoice);
        const storedRate = Number(localStorage.getItem(ratePreference));
        if (rates.includes(storedRate)) {
          rateRef.current = storedRate;
          setRate(storedRate);
        }
      } catch {
        // Use the default voice and rate when storage is unavailable.
      }
      setDownloadSize((current) => current ?? size);
    });
    return () => {
      mounted = false;
      playbackRef.current?.controller.abort();
      downloadRef.current?.abort();
    };
  }, []);

  const scrubberVisible =
    scrubberPage !== null &&
    (status.state === 'playing' || status.state === 'paused');

  useEffect(() => {
    onActiveChange?.(scrubberVisible);
    return () => onActiveChange?.(false);
  }, [onActiveChange, scrubberVisible]);

  // Smoothly advance the Reels-style progress bar during playback without 60fps React re-renders.
  useEffect(() => {
    if (status.state !== 'playing' || scrubProgress !== null) return;
    let frameId = 0;
    const tick = () => {
      const playback = playbackRef.current;
      const activePage = activePageRef.current;
      const liveClip = liveClipRef.current;
      if (
        playback &&
        activePage &&
        liveClip &&
        liveClip.position === activePage.position &&
        !scrubbingRef.current
      ) {
        const { player } = playback;
        if (Number.isFinite(player.duration) && player.duration > 0) {
          const clipFraction = player.currentTime / player.duration;
          const next = progressForClip(
            activePage.timeline,
            liveClip.chunkIndex,
            clipFraction
          );
          updateProgressVisual(next, false);
        }
      }
      frameId = window.requestAnimationFrame(tick);
    };
    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [status.state, scrubProgress, updateProgressVisual]);

  // Hold the right 35% of the reader page while playing to temporarily speed up playback (2x).
  useEffect(() => {
    if (status.state !== 'playing') {
      delete document.documentElement.dataset.audiobookPlaying;
      return;
    }

    document.documentElement.dataset.audiobookPlaying = 'true';
    const touchRoot =
      controlsRef.current?.closest('main') ?? document.documentElement;
    let press: {
      pointerId: number;
      x: number;
      y: number;
      touch: boolean;
    } | null = null;
    let timer: number | undefined;
    let holdActivated = false;
    let suppressTapUntil = 0;

    const pageAt = (target: EventTarget | null) =>
      target instanceof Element ? target.closest('[data-reader-page]') : null;

    const releaseBoost = (lock = false) => {
      window.clearTimeout(timer);
      timer = undefined;
      press = null;
      if (holdActivated) {
        holdActivated = false;
        suppressTapUntil = Date.now() + 500;
        if (
          speedBoostRef.current === 'held' ||
          speedBoostRef.current === 'held-touch'
        ) {
          changeSpeedBoost(lock ? 'locked' : null);
        }
      }
    };

    const onDown = (event: PointerEvent) => {
      if (!event.isPrimary) {
        if (event.pointerType === 'touch') releaseBoost();
        return;
      }
      if (speedBoostRef.current === 'locked') return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const page = pageAt(event.target);
      const pageBounds = page?.getBoundingClientRect();
      const holdBounds =
        pageBounds && pageBounds.width > 0
          ? pageBounds
          : { left: 0, width: window.innerWidth };
      if (
        !page ||
        (event.target instanceof Element &&
          event.target.closest(
            'button, a, input, textarea, select, [contenteditable], [data-audiobook-scrubber]'
          )) ||
        document.querySelector('dialog[open]') ||
        !isInHoldBoostZone(event.clientX, holdBounds)
      ) {
        return;
      }
      releaseBoost();
      press = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        touch: event.pointerType === 'touch',
      };
      timer = window.setTimeout(() => {
        const player = playbackRef.current?.player;
        if (!press || !player || player.paused) {
          releaseBoost();
          return;
        }
        holdActivated = true;
        suppressTapUntil = Infinity;
        changeSpeedBoost(press.touch ? 'held-touch' : 'held');
      }, HOLD_BOOST_DELAY_MS);
    };

    const onMove = (event: PointerEvent) => {
      if (
        press &&
        !holdActivated &&
        event.pointerId === press.pointerId &&
        Math.hypot(event.clientX - press.x, event.clientY - press.y) > 12
      ) {
        releaseBoost();
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      // Ordinary swipes still scroll. Once the hold is active, reserve its drag for the speed lock.
      if (
        press?.touch &&
        holdActivated &&
        event.touches.length === 1 &&
        event.cancelable
      ) {
        event.preventDefault();
      }
    };

    const onEnd = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointerId) return;
      if (holdActivated && event.type === 'pointerup') {
        const vertical = event.clientY - press.y;
        const horizontal = Math.abs(event.clientX - press.x);
        releaseBoost(
          press.touch &&
            vertical >= LOCK_BOOST_SWIPE_PX &&
            vertical > horizontal
        );
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      releaseBoost();
    };

    const onInterrupt = () => releaseBoost();

    const onContextMenu = (event: Event) => {
      if (pageAt(event.target) && (press || Date.now() < suppressTapUntil)) {
        event.preventDefault();
      }
    };

    const onTap = (event: Event) => {
      if (pageAt(event.target) && Date.now() < suppressTapUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
    touchRoot.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('touchend', onTap, true);
    window.addEventListener('click', onTap, true);
    window.addEventListener('dblclick', onTap, true);
    window.addEventListener('scroll', onInterrupt, true);
    window.addEventListener('blur', onInterrupt);
    document.addEventListener('visibilitychange', onInterrupt);

    return () => {
      releaseBoost();
      delete document.documentElement.dataset.audiobookPlaying;
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      touchRoot.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('touchend', onTap, true);
      window.removeEventListener('click', onTap, true);
      window.removeEventListener('dblclick', onTap, true);
      window.removeEventListener('scroll', onInterrupt, true);
      window.removeEventListener('blur', onInterrupt);
      document.removeEventListener('visibilitychange', onInterrupt);
    };
  }, [status.state, changeSpeedBoost]);

  const openPlayer = () => {
    setSelectedPosition(getPosition());
    setOpen(true);
    if (downloadRef.current) return;
    void readDownloadSize().then((size) => {
      if (!downloadRef.current) setDownloadSize(size);
    });
  };

  const downloadWilga = async () => {
    if (downloadRef.current) return;
    const controller = new AbortController();
    downloadRef.current = controller;
    setDownload({ state: 'loading', loadedBytes: 0 });
    let worker: Worker | undefined;
    try {
      worker = createAudiobookWorker();
      await requestAudiobook(
        worker,
        { type: 'prepare' },
        controller.signal,
        setDownload
      );
      const size = await readDownloadSize();
      controller.signal.throwIfAborted();
      setDownloadSize(size);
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
    void readDownloadSize().then((size) => {
      if (!downloadRef.current) setDownloadSize(size);
    });
  };

  const takePendingSeek = (): PendingSeek | null => {
    const nextSeek = pendingSeekRef.current;
    pendingSeekRef.current = null;
    return nextSeek;
  };

  const resetPlaybackRefs = () => {
    activePageRef.current = null;
    liveClipRef.current = null;
    desiredPlayingRef.current = false;
    seekControllerRef.current = null;
    pendingSeekRef.current = null;
    scrubbingRef.current = false;
    wasPlayingBeforeScrubRef.current = false;
    lastHighlightRef.current = null;
  };

  const stop = () => {
    playbackRef.current?.controller.abort();
    playbackRef.current = null;
    resetPlaybackRefs();
    changeSpeedBoost(null);
    setScrubProgress(null);
    setScrubberPage(null);
    updateProgressVisual(0, true);
    setStatus({ state: 'idle' });
    onHighlight(null);
  };

  const resume = () => {
    const playback = playbackRef.current;
    if (!playback) return;
    const seekSignal = seekControllerRef.current?.signal;
    void playback.player.play().catch((error: unknown) => {
      if (
        playback.controller.signal.aborted ||
        seekSignal?.aborted ||
        (error instanceof DOMException &&
          (error.name === 'NotAllowedError' || error.name === 'AbortError'))
      )
        return;
      stop();
      const message = 'Nie udało się wznowić odtwarzania.';
      setStatus({ state: 'error', message });
    });
  };

  const applySeek = (fraction: number, resumePlaying: boolean) => {
    const playback = playbackRef.current;
    const activePage = activePageRef.current;
    const seekController = seekControllerRef.current;
    if (!playback || !activePage || !seekController) return;
    const target = locateTimelinePosition(activePage.timeline, fraction);
    const targetChunk = activePage.chunks[target.chunkIndex];
    const visualProgress = progressForClip(
      activePage.timeline,
      target.chunkIndex,
      target.offsetFraction
    );
    updateProgressVisual(visualProgress, true);
    if (targetChunk) {
      lastHighlightRef.current = targetChunk;
      onHighlight(targetChunk);
    }
    desiredPlayingRef.current = resumePlaying;
    const { player } = playback;
    const live = liveClipRef.current;
    if (
      !pendingSeekRef.current &&
      live !== null &&
      live.position === activePage.position &&
      live.chunkIndex === target.chunkIndex &&
      Number.isFinite(player.duration) &&
      player.duration > 0
    ) {
      player.currentTime = Math.min(
        player.duration * 0.99,
        target.offsetFraction * player.duration
      );
      if (resumePlaying) {
        resume();
      } else {
        player.pause();
        setStatus({ state: 'paused', position: activePage.position });
      }
      return;
    }
    liveClipRef.current = null;
    pendingSeekRef.current = {
      chunkIndex: target.chunkIndex,
      offsetFraction: target.offsetFraction,
    };
    seekController.abort(new DOMException('Seek', 'AbortError'));
    player.pause();
  };

  const handleScrubStart = (fraction: number) => {
    const playback = playbackRef.current;
    const activePage = activePageRef.current;
    if (!playback || !activePage || !seekControllerRef.current) return;
    scrubbingRef.current = true;
    wasPlayingBeforeScrubRef.current = liveClipRef.current
      ? !playback.player.paused
      : desiredPlayingRef.current;
    playback.player.pause();
    if (speedBoostRef.current !== 'locked') changeSpeedBoost(null);
    setScrubProgress(fraction);
    const target = locateTimelinePosition(activePage.timeline, fraction);
    const targetChunk = activePage.chunks[target.chunkIndex];
    if (targetChunk) onHighlight(targetChunk);
  };

  const handleScrubMove = (fraction: number) => {
    const activePage = activePageRef.current;
    if (!activePage || !seekControllerRef.current) return;
    setScrubProgress(fraction);
    const target = locateTimelinePosition(activePage.timeline, fraction);
    const targetChunk = activePage.chunks[target.chunkIndex];
    if (targetChunk) onHighlight(targetChunk);
  };

  const handleScrubEnd = (fraction: number) => {
    const shouldResume = wasPlayingBeforeScrubRef.current;
    scrubbingRef.current = false;
    setScrubProgress(null);
    if (!activePageRef.current || !seekControllerRef.current) return;
    applySeek(fraction, shouldResume);
  };

  const handleScrubCancel = () => {
    const playback = playbackRef.current;
    const shouldResume = wasPlayingBeforeScrubRef.current;
    scrubbingRef.current = false;
    setScrubProgress(null);
    if (!playback || !activePageRef.current) return;
    if (lastHighlightRef.current) onHighlight(lastHighlightRef.current);
    desiredPlayingRef.current = shouldResume;
    if (shouldResume && liveClipRef.current) {
      resume();
    }
  };

  const handleStepSeek = (fraction: number) => {
    const playback = playbackRef.current;
    if (!playback || !activePageRef.current || !seekControllerRef.current)
      return;
    const shouldResume = liveClipRef.current
      ? !playback.player.paused
      : desiredPlayingRef.current;
    applySeek(fraction, shouldResume);
  };

  const start = async (
    first: number,
    continuous: boolean,
    offset = 0,
    autoPlay = true
  ) => {
    const last = continuous ? total : first;
    stop();
    setProgressError(null);
    setSkipped(null);
    setOpen(false);
    const playback: Playback = {
      position: first,
      continuous,
      controller: new AbortController(),
      player: new Audio(),
    };
    playbackRef.current = playback;
    desiredPlayingRef.current = autoPlay;
    const {
      player,
      controller: { signal },
    } = playback;
    setAudioRate(player, rateRef.current);
    setStatus({ state: 'loading' });

    const preparedPages = new Map<number, Promise<PreparedPage | null>>();

    const skipped: number[] = [];

    const getPreparedPage = (pos: number): Promise<PreparedPage | null> => {
      if (pos > last) return Promise.resolve(null);
      const existing = preparedPages.get(pos);
      if (existing) return existing;
      const loading = (async (): Promise<PreparedPage | null> => {
        signal.throwIfAborted();
        const text = await readText(pos);
        signal.throwIfAborted();
        const chunks = playbackChunks(text, pos);
        if (!chunks.length) return null;
        const tail = chunks.at(-1)!;
        if (unit === 'Strona') {
          // Also reconstruct the first word on a direct jump or a restored page.
          if (pos > 1 && /^\p{Ll}/u.test(chunks[0].text)) {
            const previous = await readText(pos - 1);
            signal.throwIfAborted();
            const previousTail = playbackChunks(previous, pos - 1).at(-1);
            if (previousTail)
              chunks[0].text =
                joinPageBoundary(previousTail, text) + chunks[0].text;
          }
          if (pos < last && !/[.!?…][”»)]?$/u.test(tail.text)) {
            const next = await readText(pos + 1);
            signal.throwIfAborted();
            joinPageBoundary(tail, next);
          }
        }
        return {
          position: pos,
          chunks,
          timeline: buildAudiobookTimeline(chunks),
          clipCache: new Map<number, Blob>(),
        };
      })().catch((error: unknown) => {
        preparedPages.delete(pos);
        throw error;
      });
      preparedPages.set(pos, loading);
      return loading;
    };

    const findNextPreparedPage = async (
      fromPos: number
    ): Promise<PreparedPage | null> => {
      for (let pos = fromPos; pos <= last; pos++) {
        signal.throwIfAborted();
        const page = await getPreparedPage(pos);
        if (page) return page;
      }
      return null;
    };

    try {
      let foundAnyChunk = false;
      let worker: Worker | null = null;

      for (let position = first; position <= last; position++) {
        signal.throwIfAborted();
        const prepared = await getPreparedPage(position);
        signal.throwIfAborted();
        if (!prepared) {
          if (unit === 'Strona' && continuous) {
            skipped.push(position);
            const pages = skipped.slice(-8).join(', ');
            setSkipped(
              skipped.length === 1
                ? `Pominięto stronę ${position} bez tekstu. Odczyt skanów wymaga OCR.`
                : `Pominięto strony bez tekstu: ${skipped.length > 8 ? '… ' : ''}${pages}. Odczyt skanów wymaga OCR.`
            );
          }
          preparedPages.delete(position);
          continue;
        }
        foundAnyChunk = true;

        if (!worker) {
          worker = createAudiobookWorker();
          const activeWorker = worker;
          signal.addEventListener(
            'abort',
            () => {
              activeWorker.terminate();
              player.pause();
              player.removeAttribute('src');
              player.load();
            },
            { once: true }
          );
        }

        const { chunks: pageChunks, timeline, clipCache } = prepared;
        activePageRef.current = { position, chunks: pageChunks, timeline };
        liveClipRef.current = null;
        pendingSeekRef.current = null;
        scrubbingRef.current = false;
        lastHighlightRef.current = null;
        setScrubProgress(null);
        setScrubberPage(position);
        updateProgressVisual(0, true);

        let startChunkIndex =
          position === first
            ? Math.max(
                0,
                pageChunks.findIndex((chunk) => chunk.end > offset)
              )
            : 0;
        let startOffsetFraction = 0;
        let completedCurrentPage = false;

        const markCurrentPageCompleted = () => {
          if (completedCurrentPage || signal.aborted) return;
          completedCurrentPage = true;
          void onPositionComplete(position)?.catch(() => {
            setProgressError('Nie udało się zapisać postępu odsłuchu.');
          });
        };

        while (startChunkIndex < pageChunks.length) {
          signal.throwIfAborted();
          const seekController = new AbortController();
          seekControllerRef.current = seekController;
          const onOuterAbort = () => seekController.abort(signal.reason);
          signal.addEventListener('abort', onOuterAbort, { once: true });

          let nextFetchIndex = startChunkIndex;
          let prefetchedNextPage = false;
          const activeWorker = worker;
          const clips = bufferAudiobook(async () => {
            if (nextFetchIndex < pageChunks.length) {
              const chunkIndex = nextFetchIndex++;
              const chunk = pageChunks[chunkIndex];
              const cached = clipCache.get(chunkIndex);
              if (cached) return { audio: cached, chunk, chunkIndex };
              const result = await requestAudiobook(
                activeWorker,
                {
                  type: 'speech',
                  voice,
                  text: chunk.text,
                  pauseMs: chunk.pauseMs,
                  continues: chunk.continues,
                },
                seekController.signal
              );
              if (!('audio' in result))
                throw new Error('Lektor nie zwrócił nagrania.');
              clipCache.set(chunkIndex, result.audio);
              return { audio: result.audio, chunk, chunkIndex };
            }
            if (!prefetchedNextPage && position < last) {
              prefetchedNextPage = true;
              try {
                const nextPage = await findNextPreparedPage(position + 1);
                if (
                  nextPage &&
                  !seekController.signal.aborted &&
                  !nextPage.clipCache.has(0)
                ) {
                  const firstChunk = nextPage.chunks[0];
                  const result = await requestAudiobook(
                    activeWorker,
                    {
                      type: 'speech',
                      voice,
                      text: firstChunk.text,
                      pauseMs: firstChunk.pauseMs,
                      continues: firstChunk.continues,
                    },
                    seekController.signal
                  );
                  if ('audio' in result) {
                    nextPage.clipCache.set(0, result.audio);
                  }
                }
              } catch (error) {
                if (seekController.signal.aborted) throw error;
                // Prefetch errors surface cleanly when playback advances to the next position.
              }
            }
            return null;
          }, seekController.signal);

          let jumped = false;
          let initialOffset = startOffsetFraction;

          try {
            for await (const clip of clips) {
              lastHighlightRef.current = clip.chunk;
              const startProgress = progressForClip(
                timeline,
                clip.chunkIndex,
                initialOffset
              );
              updateProgressVisual(startProgress, true);
              const shouldStartPlaying =
                desiredPlayingRef.current && !scrubbingRef.current;
              try {
                await playClip(player, seekController.signal, clip.audio, {
                  offsetFraction: initialOffset,
                  autoPlay: shouldStartPlaying,
                  onLoaded: () => {
                    if (signal.aborted || seekController.signal.aborted) return;
                    liveClipRef.current = {
                      position: clip.chunk.position,
                      chunkIndex: clip.chunkIndex,
                    };
                    if (
                      (!desiredPlayingRef.current || scrubbingRef.current) &&
                      !player.paused
                    ) {
                      player.pause();
                    } else if (
                      desiredPlayingRef.current &&
                      player.paused &&
                      !scrubbingRef.current
                    ) {
                      resume();
                    }
                  },
                  onStatus: (state) => {
                    if (signal.aborted || seekController.signal.aborted) return;
                    if (scrubbingRef.current) {
                      if (state === 'playing') player.pause();
                      return;
                    }
                    if (state === 'playing' && !desiredPlayingRef.current) {
                      player.pause();
                      return;
                    }
                    playback.position = clip.chunk.position;
                    remember({
                      position: playback.position,
                      offset: clip.chunk.start,
                      continuous,
                    });
                    desiredPlayingRef.current = state === 'playing';
                    setStatus({ state, position: clip.chunk.position });
                    onHighlight(clip.chunk);
                  },
                  onProgress: (clipFraction) => {
                    if (scrubbingRef.current) return;
                    const next = progressForClip(
                      timeline,
                      clip.chunkIndex,
                      clipFraction
                    );
                    updateProgressVisual(next, false);
                  },
                });
              } finally {
                if (playbackRef.current === playback)
                  liveClipRef.current = null;
              }
              signal.throwIfAborted();
              if (clip.chunkIndex === pageChunks.length - 1) {
                markCurrentPageCompleted();
              }
              initialOffset = 0;
            }
          } catch (error) {
            if (signal.aborted) throw error;
            const nextSeek = takePendingSeek();
            if (nextSeek) {
              startChunkIndex = nextSeek.chunkIndex;
              startOffsetFraction = nextSeek.offsetFraction;
              jumped = true;
            } else {
              throw error;
            }
          } finally {
            signal.removeEventListener('abort', onOuterAbort);
            if (seekControllerRef.current === seekController) {
              seekControllerRef.current = null;
            }
          }

          if (!jumped) break;
        }

        activePageRef.current = null;
        liveClipRef.current = null;
        scrubbingRef.current = false;
        setScrubProgress(null);
        preparedPages.delete(position);

        signal.throwIfAborted();
        markCurrentPageCompleted();
      }

      if (!foundAnyChunk) {
        setSkipped(null);
        throw new Error(
          unit === 'Strona'
            ? 'Brak tekstu do odczytania. Strony zapisane jako obraz wymagają OCR.'
            : 'Brak tekstu do odczytania.'
        );
      }

      signal.throwIfAborted();
      remember(null);
      setStatus({ state: 'done' });
    } catch (error) {
      if (!signal.aborted) {
        const size = await readDownloadSize();
        if (signal.aborted) return;
        const message =
          error instanceof Error
            ? error.message
            : 'Nie udało się uruchomić lektora.';
        setDownloadSize(size);
        setStatus({ state: 'error', message });
      }
    } finally {
      preparedPages.clear();
      if (playbackRef.current === playback) {
        playback.controller.abort();
        playbackRef.current = null;
        resetPlaybackRefs();
        changeSpeedBoost(null);
        setScrubProgress(null);
        setScrubberPage(null);
        updateProgressVisual(0, true);
        onHighlight(null);
      }
    }
  };

  useImperativeHandle(ref, () => ({
    goToPage(position) {
      const current = playbackRef.current;
      if (!current || position === current.position) return;
      if (position === null) {
        stop();
        return;
      }
      void start(position, current.continuous, 0, desiredPlayingRef.current);
    },
    readAt(position, offset) {
      const page = activePageRef.current;
      if (!page || page.position !== position) return;
      const index = page.chunks.findIndex(
        (chunk) => chunk.start <= offset && offset < chunk.end
      );
      if (index !== -1)
        applySeek(page.timeline.segments[index].startFraction, true);
    },
  }));

  const boostLocked = speedBoost === 'locked';
  const showHeldBoost =
    !boostLocked && speedBoost !== null && status.state === 'playing';
  const boostLabel = `${String(boostedAudiobookRate(rate)).replace('.', ',')}×`;

  const changeRate = (nextRate: number) => {
    rateRef.current = nextRate;
    if (speedBoostRef.current === 'locked') {
      changeSpeedBoost(null);
    } else {
      const player = playbackRef.current?.player;
      if (player) {
        setAudioRate(
          player,
          speedBoostRef.current ? boostedAudiobookRate(nextRate) : nextRate
        );
      }
    }
    setRate(nextRate);
    savePreference(ratePreference, String(nextRate));
  };

  const resumeHere =
    unit === 'Strona' &&
    saved &&
    (saved.offset > 0 || saved.continuous) &&
    saved.position === getPosition()
      ? saved
      : null;
  const togglePlayback = () => {
    switch (status.state) {
      case 'loading':
        return;
      case 'playing': {
        if (speedBoostRef.current !== 'locked') changeSpeedBoost(null);
        desiredPlayingRef.current = false;
        const playback = playbackRef.current;
        if (playback) {
          playback.player.pause();
          if (!liveClipRef.current) {
            setStatus({
              state: 'paused',
              position: activePageRef.current?.position ?? status.position,
            });
          }
        }
        return;
      }
      case 'paused': {
        desiredPlayingRef.current = true;
        if (liveClipRef.current) {
          resume();
        } else {
          setStatus({
            state: 'playing',
            position: activePageRef.current?.position ?? status.position,
          });
        }
        return;
      }
      default: {
        const position = getPosition();
        if (position === null) openPlayer();
        else if (resumeHere)
          void start(position, resumeHere.continuous, resumeHere.offset);
        else void start(position, false);
      }
    }
  };

  const active =
    status.state === 'loading' ||
    status.state === 'playing' ||
    status.state === 'paused';
  const wilgaReady = downloadSize === 0;
  const showPlaybackControls = active || (wilgaReady && total > 0);
  const playbackLabel =
    status.state === 'loading'
      ? 'Przygotowywanie odsłuchu…'
      : status.state === 'playing'
        ? 'Pauza'
        : status.state === 'paused'
          ? 'Wznów odtwarzanie'
          : resumeHere
            ? 'Kontynuuj odsłuch'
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
      ? 'Przygotowywanie lektora Wilga…'
      : 'Pobieranie lektora Wilga…';
  const progressMax = downloadSize || 1;
  const downloadedBytes =
    download.state === 'loading'
      ? Math.min(download.loadedBytes, progressMax)
      : progressMax;
  const downloadPercent = `${Math.floor((downloadedBytes / progressMax) * 100)}%`;

  return (
    <fieldset
      ref={controlsRef}
      className="pointer-events-auto flex shrink-0 items-center gap-1"
    >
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
            className="h-11 w-12 cursor-pointer appearance-none rounded-full border-l border-zinc-200 bg-transparent px-1.5 text-center text-xs font-semibold tabular-nums [text-align-last:center] hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-zinc-700 dark:hover:bg-zinc-800"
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

      {boostLocked && (
        <button
          type="button"
          data-audiobook-boost
          aria-label={`Odblokuj przyspieszenie ${boostLabel}`}
          title="Odblokuj przyspieszenie"
          className={`${speedBoostClass} min-h-11 cursor-pointer hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 active:opacity-80 dark:hover:bg-zinc-300`}
          onClick={(event) => {
            if (document.activeElement === event.currentTarget) {
              playButtonRef.current?.focus({ preventScroll: true });
            }
            changeSpeedBoost(null);
          }}
        >
          <Lock className="size-3.5" aria-hidden="true" />
          <span>{boostLabel}</span>
        </button>
      )}

      {showHeldBoost && (
        <output
          data-audiobook-boost
          className={`${speedBoostClass} pointer-events-none`}
        >
          <FastForward className="size-3.5" aria-hidden="true" />
          <span>{boostLabel}</span>
          {speedBoost === 'held-touch' && (
            <span>Przesuń w dół, by zablokować</span>
          )}
        </output>
      )}

      {scrubberVisible && (
        <AudiobookScrubber
          unit={unit}
          position={scrubberPage}
          progress={progress}
          scrubProgress={scrubProgress}
          fillRef={scrubberFillRef}
          thumbRef={scrubberThumbRef}
          onScrubStart={handleScrubStart}
          onScrubMove={handleScrubMove}
          onScrubEnd={handleScrubEnd}
          onScrubCancel={handleScrubCancel}
          onStepSeek={handleStepSeek}
        />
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
                  {wilgaReady && (
                    <span className="ml-1.5 text-xs font-normal text-zinc-500 dark:text-zinc-400">
                      · Pobrany
                    </span>
                  )}
                </legend>
                {voiceIds.map((voiceId) => (
                  <label
                    key={voiceId}
                    htmlFor={`${id}-voice-${voiceId}`}
                    aria-labelledby={`${id}-${voiceId}-label`}
                    className="flex min-h-11 items-center gap-2 rounded-xl border border-zinc-200 px-2.5 py-2 text-sm has-checked:border-blue-600 has-checked:bg-blue-50 dark:border-zinc-700 dark:has-checked:border-blue-400 dark:has-checked:bg-blue-950/50"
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
                        {WILGA_VOICES[voiceId].name}
                      </span>
                      <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                        {WILGA_VOICES[voiceId].label}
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
              {wilgaReady ? (
                <>
                  {saved && !active && (
                    <button
                      type="button"
                      className={optionClass}
                      onClick={() =>
                        void start(
                          saved.position,
                          saved.continuous,
                          saved.offset
                        )
                      }
                    >
                      Kontynuuj odsłuch · {unit.toLowerCase()} {saved.position}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={selectedPosition === null}
                    className={optionClass}
                    onClick={() =>
                      selectedPosition !== null &&
                      void start(selectedPosition, false)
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
                      onClick={() => void start(selectedPosition, true)}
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
                    onClick={() => void start(1, true)}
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
                    aria-label="Pobieranie lektora Wilga"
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
              ) : downloadSize === null ? (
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
                    onClick={() => void downloadWilga()}
                  >
                    Pobierz lektora Wilga (ok.{' '}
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
            : !open && skipped
              ? { id, kind: 'info', text: skipped }
              : null
        }
        onDismiss={() => {
          if (status.state === 'error') setStatus({ state: 'idle' });
          else if (progressError) setProgressError(null);
          else setSkipped(null);
        }}
      />
    </fieldset>
  );
}
