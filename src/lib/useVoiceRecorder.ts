'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  MAX_AUDIO_DATA_URL_CHARS,
  MAX_RECORDING_SECONDS,
  normalizeAudioDataUrl,
  type RecallAudioPayload,
} from './quizTypes';

const PREFERRED_AUDIO_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
] as const;

const VOICE_BITRATE_BPS = 32_000;

export type VoiceRecorderState =
  | 'idle'
  | 'requesting'
  | 'recording'
  | 'recorded';

function subscribeNoop(): () => void {
  return () => {};
}

function getRecorderSupportSnapshot(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  );
}

function getRecorderSupportServerSnapshot(): boolean {
  return false;
}

function pickSupportedAudioMimeType(): string {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof MediaRecorder.isTypeSupported !== 'function'
  ) {
    return '';
  }
  for (const candidate of PREFERRED_AUDIO_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return '';
}

function extensionForMimeType(mimeType: string): string {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  switch (base) {
    case 'audio/mp4':
    case 'audio/x-m4a':
      return 'm4a';
    case 'audio/ogg':
      return 'ogg';
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'mp3';
    case 'audio/wav':
      return 'wav';
    case 'audio/aac':
      return 'aac';
    default:
      return 'webm';
  }
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Nie udało się odczytać nagrania audio.'));
      }
    };
    reader.onerror = () => {
      reject(new Error('Nie udało się odczytać nagrania audio.'));
    };
    reader.readAsDataURL(blob);
  });
}

export async function blobToRecallAudio(
  blob: Blob,
  durationSec: number
): Promise<RecallAudioPayload> {
  const rawDataUrl = await readBlobAsDataUrl(blob);
  const commaIdx = rawDataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Nie udało się zakodować nagrania głosowego.');
  }

  let dataUrl = normalizeAudioDataUrl(rawDataUrl);
  // Some browsers produce an empty MIME type (`data:application/octet-stream;base64,...` or `data:;base64,...`)
  if (!/^data:audio\//i.test(dataUrl)) {
    const fallbackMime = blob.type.startsWith('audio/')
      ? blob.type
      : 'audio/webm';
    const base64 = rawDataUrl.slice(commaIdx + 1);
    dataUrl = normalizeAudioDataUrl(`data:${fallbackMime};base64,${base64}`);
  }

  if (dataUrl.length > MAX_AUDIO_DATA_URL_CHARS) {
    throw new Error(
      'Nagranie jest zbyt długie do wysłania. Nagraj krótszą odpowiedź (do 90 s).'
    );
  }

  const ext = extensionForMimeType(blob.type || 'audio/webm');
  return {
    dataUrl,
    filename: `recall.${ext}`,
    durationSec: Math.max(
      1,
      Math.min(MAX_RECORDING_SECONDS, Math.round(durationSec))
    ),
  };
}

function mapRecordingError(err: unknown): string {
  if (err instanceof DOMException) {
    if (
      err.name === 'NotAllowedError' ||
      err.name === 'PermissionDeniedError'
    ) {
      return 'Brak dostępu do mikrofonu. Zezwól przeglądarce na użycie mikrofonu w ustawieniach.';
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return 'Nie znaleziono mikrofonu na tym urządzeniu.';
    }
    if (err.name === 'NotReadableError') {
      return 'Mikrofon jest zajęty przez inną aplikację.';
    }
  }
  return 'Nie udało się uruchomić nagrywania głosu.';
}

export function formatRecordingDuration(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function useVoiceRecorder() {
  const isSupported = useSyncExternalStore(
    subscribeNoop,
    getRecorderSupportSnapshot,
    getRecorderSupportServerSnapshot
  );

  const [state, setState] = useState<VoiceRecorderState>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const requestingRef = useRef(false);
  const requestTokenRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const startedAtRef = useRef<number>(0);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  const revokeCurrentUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const stopRecording = useCallback(() => {
    requestTokenRef.current += 1;
    requestingRef.current = false;
    stopTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        stopStream();
        if (mountedRef.current) {
          setState('idle');
        }
      }
    } else if (mountedRef.current) {
      setState((prev) => (prev === 'requesting' ? 'idle' : prev));
    }
  }, [stopStream, stopTimer]);

  const clearRecording = useCallback(() => {
    requestTokenRef.current += 1;
    requestingRef.current = false;
    stopTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      recorder.onerror = null;
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors during cleanup.
      }
    }
    recorderRef.current = null;
    stopStream();
    revokeCurrentUrl();
    chunksRef.current = [];
    if (mountedRef.current) {
      setAudioBlob(null);
      setAudioUrl(null);
      setElapsedSec(0);
      setError(null);
      setState('idle');
    }
  }, [revokeCurrentUrl, stopStream, stopTimer]);

  const startRecording = useCallback(async () => {
    if (requestingRef.current) return;
    if (!getRecorderSupportSnapshot()) {
      setError('Twoja przeglądarka nie obsługuje nagrywania głosu.');
      return;
    }

    clearRecording();
    const token = ++requestTokenRef.current;
    requestingRef.current = true;
    setError(null);
    setState('requesting');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      if (requestTokenRef.current === token) {
        requestingRef.current = false;
        if (mountedRef.current) {
          setState('idle');
          setError(mapRecordingError(err));
        }
      }
      return;
    }

    if (!mountedRef.current || requestTokenRef.current !== token) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    requestingRef.current = false;

    streamRef.current = stream;
    chunksRef.current = [];

    const preferredMime = pickSupportedAudioMimeType();
    let recorder: MediaRecorder;
    try {
      const options: MediaRecorderOptions = {
        audioBitsPerSecond: VOICE_BITRATE_BPS,
        ...(preferredMime ? { mimeType: preferredMime } : {}),
      };
      recorder = new MediaRecorder(stream, options);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch (err) {
        stopStream();
        setState('idle');
        setError(mapRecordingError(err));
        return;
      }
    }

    recorderRef.current = recorder;
    startedAtRef.current = Date.now();

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      stopTimer();
      stopStream();
      recorderRef.current = null;
      if (mountedRef.current) {
        setState('idle');
        setError('Wystąpił błąd podczas nagrywania głosówki.');
      }
    };

    recorder.onstop = () => {
      stopTimer();
      stopStream();
      recorderRef.current = null;

      if (!mountedRef.current) return;

      const duration = Math.max(
        1,
        Math.round((Date.now() - startedAtRef.current) / 1000)
      );
      const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
      const blob = new Blob(chunksRef.current, { type: mimeType });
      chunksRef.current = [];

      if (blob.size === 0) {
        setState('idle');
        setError('Nagranie jest puste. Spróbuj nagrać głosówkę jeszcze raz.');
        return;
      }

      revokeCurrentUrl();
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      setAudioBlob(blob);
      setAudioUrl(url);
      setElapsedSec(Math.min(duration, MAX_RECORDING_SECONDS));
      setState('recorded');
    };

    try {
      recorder.start();
    } catch (err) {
      stopStream();
      recorderRef.current = null;
      setState('idle');
      setError(mapRecordingError(err));
      return;
    }

    setElapsedSec(0);
    setState('recording');

    timerRef.current = window.setInterval(() => {
      const secs = Math.floor((Date.now() - startedAtRef.current) / 1000);
      if (!mountedRef.current) return;
      setElapsedSec(Math.min(secs, MAX_RECORDING_SECONDS));
      if (secs >= MAX_RECORDING_SECONDS) {
        stopRecording();
      }
    }, 500);
  }, [clearRecording, revokeCurrentUrl, stopRecording, stopStream, stopTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestTokenRef.current += 1;
      requestingRef.current = false;
      stopTimer();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.ondataavailable = null;
        recorder.onerror = null;
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors on unmount.
        }
      }
      recorderRef.current = null;
      stopStream();
      revokeCurrentUrl();
    };
  }, [revokeCurrentUrl, stopStream, stopTimer]);

  return {
    isSupported,
    state,
    elapsedSec,
    audioBlob,
    audioUrl,
    error,
    startRecording,
    stopRecording,
    clearRecording,
  };
}
