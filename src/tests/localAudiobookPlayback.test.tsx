import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalAudiobook } from '../components/LocalAudiobook';
import type { AudiobookChunk } from '../lib/localAudiobook';
import type { AudiobookWorkerRequest } from '../lib/wilgaAssets';

const workerMocks = vi.hoisted(() => ({
  createAudiobookWorker: vi.fn(),
  wilgaDownloadBytes: vi.fn(),
}));

vi.mock('../lib/localAudiobook', async () => {
  const actual = await vi.importActual<typeof import('../lib/localAudiobook')>(
    '../lib/localAudiobook'
  );
  return {
    ...actual,
    createAudiobookWorker: workerMocks.createAudiobookWorker,
  };
});

vi.mock('../lib/wilgaAssets', async () => {
  const actual =
    await vi.importActual<typeof import('../lib/wilgaAssets')>(
      '../lib/wilgaAssets'
    );
  return {
    ...actual,
    wilgaDownloadBytes: workerMocks.wilgaDownloadBytes,
  };
});

class FakeAudio extends EventTarget {
  src = '';
  duration = 10;
  currentTime = 0;
  paused = true;
  ended = false;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  playCalls = 0;
  loadCalls = 0;
  deferMetadata = false;

  play = vi.fn(() => {
    this.playCalls++;
    this.paused = false;
    this.ended = false;
    if (!this.deferMetadata) {
      queueMicrotask(() => {
        if (!this.paused) {
          this.dispatchEvent(new Event('loadedmetadata'));
          this.dispatchEvent(new Event('playing'));
        }
      });
    }
    return Promise.resolve();
  });

  emitLoadedMetadata() {
    this.dispatchEvent(new Event('loadedmetadata'));
    if (!this.paused) {
      this.dispatchEvent(new Event('playing'));
    }
  }

  pause = vi.fn(() => {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  });

  load = vi.fn(() => {
    this.loadCalls++;
    queueMicrotask(() => {
      this.dispatchEvent(new Event('loadedmetadata'));
    });
  });

  removeAttribute = vi.fn((name: string) => {
    if (name === 'src') this.src = '';
  });

  finishClip() {
    this.ended = true;
    this.paused = true;
    this.currentTime = this.duration;
    this.dispatchEvent(new Event('ended'));
  }
}

class ControlledWorker extends EventTarget {
  requests: Array<Extract<AudiobookWorkerRequest, { type: 'speech' }>> = [];
  terminated = false;
  autoResolve = false;

  postMessage(message: AudiobookWorkerRequest) {
    if (message.type !== 'speech') return;
    this.requests.push(message);
    if (this.autoResolve) {
      this.resolveRequest(message.id, message.text);
    }
  }

  resolveRequest(id: number | undefined, label = 'wav') {
    const audio = new Blob([label], { type: 'audio/wav' });
    this.dispatchEvent(new MessageEvent('message', { data: { id, audio } }));
  }

  terminate() {
    this.terminated = true;
  }
}

let container: HTMLDivElement;
let root: Root;
let latestAudio: FakeAudio;
let latestWorker: ControlledWorker;
let objectUrlCounter = 0;

function setSliderValue(input: HTMLInputElement, value: number) {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  );
  descriptor?.set?.call(input, String(value));
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  objectUrlCounter = 0;

  workerMocks.wilgaDownloadBytes.mockResolvedValue(0);
  workerMocks.createAudiobookWorker.mockImplementation(() => {
    latestWorker = new ControlledWorker();
    return latestWorker as unknown as Worker;
  });

  vi.stubGlobal(
    'Audio',
    vi.fn(function MockAudio() {
      const instance = new FakeAudio();
      latestAudio = instance;
      return instance;
    })
  );
  vi.spyOn(URL, 'createObjectURL').mockImplementation(
    (blob) => `blob:test-${++objectUrlCounter}-${(blob as Blob).size}`
  );
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  HTMLDialogElement.prototype.showModal = vi.fn(function (
    this: HTMLDialogElement
  ) {
    this.open = true;
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false;
  });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('LocalAudiobook seek, pause, and cross-page prefetch reliability', () => {
  it('routes a quick seek back to chunk A through pending seek while uncached chunk B is still synthesizing', async () => {
    const highlights: Array<AudiobookChunk | null> = [];
    const pageText =
      'Pierwsze zdanie. Drugie zdanie. Trzecie zdanie. Czwarte zdanie. Piąte zdanie.';

    await act(async () => {
      root.render(
        <LocalAudiobook
          title="Testowa książka"
          unit="Strona"
          total={1}
          getPosition={() => 1}
          readText={() => pageText}
          onHighlight={(chunk) => highlights.push(chunk)}
          onPositionComplete={() => undefined}
        />
      );
    });
    await flushMicrotasks();

    const startButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Przeczytaj tę stronę"]'
    );
    expect(startButton).not.toBeNull();

    await act(async () => {
      startButton!.click();
    });
    await flushMicrotasks();

    // Synthesize chunk 0 so playback starts on chunk 0 (cached in clipCache).
    expect(latestWorker.requests[0]?.text).toBe('Pierwsze zdanie.');
    await act(async () => {
      latestWorker.resolveRequest(latestWorker.requests[0]?.id, 'chunk-0');
    });
    await flushMicrotasks();

    const slider = container.querySelector<HTMLInputElement>(
      'input[type="range"]'
    );
    expect(slider).not.toBeNull();

    // Seek to uncached last chunk (chunk 4, ~90%).
    await act(async () => {
      setSliderValue(slider!, 90);
    });
    await flushMicrotasks();

    const chunkBRequest = latestWorker.requests.find(
      (req) => req.text === 'Piąte zdanie.'
    );
    expect(chunkBRequest).toBeDefined();

    const workerCountBeforeBackSeek = latestWorker.requests.length;

    // While chunk 4 is still synthesizing, seek back to chunk 0 (~5%).
    await act(async () => {
      setSliderValue(slider!, 5);
    });
    await flushMicrotasks();

    // Even when the stale response for chunk 4 arrives later, it must be ignored
    // and chunk 0 should resume from cache without re-synthesizing chunk 0.
    await act(async () => {
      latestWorker.resolveRequest(chunkBRequest!.id, 'stale-chunk-4');
    });
    await flushMicrotasks();

    const chunk0Requests = latestWorker.requests.filter(
      (req) => req.text === 'Pierwsze zdanie.'
    );
    expect(chunk0Requests).toHaveLength(1);
    expect(highlights.at(-1)?.text).toBe('Pierwsze zdanie.');
    expect(latestWorker.requests.length).toBeGreaterThanOrEqual(
      workerCountBeforeBackSeek
    );
  });

  it('respects Pause clicked while an uncached seek target is still synthesizing', async () => {
    const pageText =
      'Pierwsze zdanie. Drugie zdanie. Trzecie zdanie. Czwarte zdanie. Piąte zdanie.';

    await act(async () => {
      root.render(
        <LocalAudiobook
          title="Testowa książka"
          unit="Strona"
          total={1}
          getPosition={() => 1}
          readText={() => pageText}
          onHighlight={() => {}}
          onPositionComplete={() => undefined}
        />
      );
    });
    await flushMicrotasks();

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Przeczytaj tę stronę"]'
        )!
        .click();
    });
    await flushMicrotasks();

    await act(async () => {
      latestWorker.resolveRequest(latestWorker.requests[0]?.id, 'chunk-0');
    });
    await flushMicrotasks();

    const slider = container.querySelector<HTMLInputElement>(
      'input[type="range"]'
    )!;
    await act(async () => {
      setSliderValue(slider, 90);
    });
    await flushMicrotasks();

    const targetReq = latestWorker.requests.find(
      (req) => req.text === 'Piąte zdanie.'
    );
    expect(targetReq).toBeDefined();

    // User clicks Pause while the target chunk is still synthesizing.
    const pauseButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Pauza"]'
    );
    expect(pauseButton).not.toBeNull();
    const playCallsBeforePause = latestAudio.playCalls;

    await act(async () => {
      pauseButton!.click();
    });
    await flushMicrotasks();

    expect(
      container.querySelector('button[aria-label="Wznów odtwarzanie"]')
    ).not.toBeNull();

    // Target clip finishes synthesizing — playback must stay paused.
    await act(async () => {
      latestWorker.resolveRequest(targetReq!.id, 'chunk-4');
    });
    await flushMicrotasks();

    expect(latestAudio.playCalls).toBe(playCallsBeforePause);
    expect(latestAudio.paused).toBe(true);
    expect(
      container.querySelector('button[aria-label="Wznów odtwarzanie"]')
    ).not.toBeNull();
  });

  it('prefetches the next page text and first audio clip while the current page is still playing', async () => {
    const pages = ['Jedyne zdanie pierwszej strony.', 'Start drugiej strony.'];
    const readText = vi.fn((position: number) => pages[position - 1] ?? '');
    const completed: number[] = [];

    await act(async () => {
      root.render(
        <LocalAudiobook
          title="Testowa książka"
          unit="Fragment"
          total={2}
          getPosition={() => 1}
          readText={readText}
          onHighlight={() => {}}
          onPositionComplete={(position) => {
            completed.push(position);
            return undefined;
          }}
        />
      );
    });
    await flushMicrotasks();

    // Open options modal and start listening to the entire book (1..2).
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Słuchaj książki"]'
        )!
        .click();
    });
    await flushMicrotasks();

    const fullBookButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button')
    ).find((button) =>
      button.textContent?.includes('Słuchaj całej książki (od początku)')
    );
    expect(fullBookButton).toBeDefined();

    await act(async () => {
      fullBookButton!.click();
    });
    await flushMicrotasks();

    // Resolve page 1 clip so page 1 starts playing.
    expect(latestWorker.requests[0]?.text).toBe(
      'Jedyne zdanie pierwszej strony.'
    );
    await act(async () => {
      latestWorker.resolveRequest(latestWorker.requests[0]?.id, 'p1-c0');
    });
    await flushMicrotasks();

    // While page 1 is STILL playing, page 2 text and chunk 0 synthesis must already be queued!
    expect(readText).toHaveBeenCalledWith(2);
    const page2PrefetchReq = latestWorker.requests.find(
      (req) => req.text === 'Start drugiej strony.'
    );
    expect(page2PrefetchReq).toBeDefined();

    // Complete page 2 prefetch before page 1 finishes.
    await act(async () => {
      latestWorker.resolveRequest(page2PrefetchReq!.id, 'p2-c0');
    });
    await flushMicrotasks();

    const speechCountBeforeTransition = latestWorker.requests.length;

    // Now finish page 1 playback; page 2 must start immediately from prefetched cache.
    await act(async () => {
      latestAudio.finishClip();
    });
    await flushMicrotasks();

    expect(completed).toEqual([1]);
    expect(latestWorker.requests).toHaveLength(speechCountBeforeTransition);
    expect(latestAudio.paused).toBe(false);
  });

  it('preserves a seek made on page 2 before page 2 first clip finishes loading', async () => {
    const pages = [
      'Pierwsza strona.',
      'Bardzo długie zdanie na drugiej stronie.',
    ];
    const readText = vi.fn((position: number) => pages[position - 1] ?? '');

    await act(async () => {
      root.render(
        <LocalAudiobook
          title="Testowa książka"
          unit="Strona"
          total={2}
          getPosition={() => 1}
          readText={readText}
          onHighlight={() => {}}
          onPositionComplete={() => undefined}
        />
      );
    });
    await flushMicrotasks();

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Słuchaj książki"]'
        )!
        .click();
    });
    await flushMicrotasks();

    const fullBookButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button')
    ).find((button) =>
      button.textContent?.includes('Słuchaj całej książki (od początku)')
    );
    await act(async () => {
      fullBookButton!.click();
    });
    await flushMicrotasks();

    // Start page 1 playback; let page 2 prefetch complete so transition enters page 2.
    await act(async () => {
      latestWorker.resolveRequest(latestWorker.requests[0]?.id, 'p1-c0');
    });
    await flushMicrotasks();

    const page2PrefetchReq = latestWorker.requests.find(
      (req) => req.text === 'Bardzo długie zdanie na drugiej stronie.'
    );
    expect(page2PrefetchReq).toBeDefined();
    await act(async () => {
      latestWorker.resolveRequest(page2PrefetchReq!.id, 'p2-c0');
    });
    await flushMicrotasks();

    // Defer page 2's loadedmetadata while reused player still carries page 1's duration (25).
    latestAudio.duration = 25;
    latestAudio.deferMetadata = true;

    await act(async () => {
      latestAudio.finishClip();
    });
    await flushMicrotasks();

    const page2Slider = container.querySelector<HTMLInputElement>(
      'input[type="range"]'
    );
    expect(page2Slider).not.toBeNull();
    expect(page2Slider!.getAttribute('aria-valuetext')).toContain('Strona 2');

    // While page 2's clip 0 has not fired loadedmetadata yet, seek to 40%.
    // It must NOT seek in-place against page 1's stale duration (25 -> 10s).
    await act(async () => {
      setSliderValue(page2Slider!, 40);
    });
    await flushMicrotasks();

    // Now page 2's clip 0 finishes loading metadata with its real duration (10s).
    latestAudio.duration = 10;
    latestAudio.deferMetadata = false;
    await act(async () => {
      latestAudio.emitLoadedMetadata();
    });
    await flushMicrotasks();

    expect(latestAudio.currentTime).toBeCloseTo(4, 1);
  });

  it('keeps newly synthesized clips paused during an active scrubber drag and resumes on cancel', async () => {
    const longPage = Array.from(
      { length: 6 },
      (_, idx) =>
        `Zdanie numer ${idx + 1} zawiera wystarczająco dużo słów, aby podzielić stronę na kilka osobnych fragmentów audio.`
    ).join(' ');

    const highlights: Array<{ start: number; end: number } | null> = [];

    await act(async () => {
      root.render(
        <LocalAudiobook
          title="Testowa książka"
          unit="Strona"
          total={1}
          getPosition={() => 1}
          readText={() => longPage}
          onHighlight={(range) =>
            highlights.push(
              range ? { start: range.start, end: range.end } : null
            )
          }
          onPositionComplete={() => undefined}
        />
      );
    });
    await flushMicrotasks();

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Przeczytaj tę stronę"]'
        )!
        .click();
    });
    await flushMicrotasks();

    // Start playback on chunk 0 so the scrubber appears.
    await act(async () => {
      latestWorker.resolveRequest(latestWorker.requests[0]?.id, 'chunk-0');
    });
    await flushMicrotasks();

    const slider = container.querySelector<HTMLInputElement>(
      '[data-audiobook-scrubber] input[type="range"]'
    );
    const track = container.querySelector<HTMLElement>(
      '[data-audiobook-scrubber] [aria-hidden="true"]'
    );
    expect(slider).not.toBeNull();
    expect(track).not.toBeNull();
    vi.spyOn(track!, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      right: 100,
      width: 100,
      top: 0,
      bottom: 8,
      height: 8,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Seek to an uncached chunk at 80% so synthesis is in flight.
    await act(async () => {
      setSliderValue(slider!, 80);
    });
    await flushMicrotasks();

    const uncachedSeekReq = latestWorker.requests.at(-1);
    expect(uncachedSeekReq).toBeDefined();

    // Begin dragging the scrubber BEFORE the uncached seek target finishes synthesizing.
    await act(async () => {
      const pointerDown = Object.assign(
        new Event('pointerdown', { bubbles: true }),
        {
          isPrimary: true,
          pointerId: 1,
          pointerType: 'touch',
          clientX: 20,
          button: 0,
        }
      );
      slider!.dispatchEvent(pointerDown);
    });
    await flushMicrotasks();

    const highlightAfterDragStart = highlights.at(-1);
    expect(highlightAfterDragStart).not.toBeNull();

    // Uncached seek synthesis completes mid-drag: player MUST stay paused and NOT overwrite highlight.
    await act(async () => {
      latestWorker.resolveRequest(uncachedSeekReq!.id, 'chunk-target');
    });
    await flushMicrotasks();

    expect(latestAudio.paused).toBe(true);
    expect(highlights.at(-1)).toEqual(highlightAfterDragStart);

    // Cancelling the drag restores playback on the loaded clip.
    await act(async () => {
      const pointerCancel = Object.assign(
        new Event('pointercancel', { bubbles: true }),
        {
          isPrimary: true,
          pointerId: 1,
          pointerType: 'touch',
        }
      );
      slider!.dispatchEvent(pointerCancel);
    });
    await flushMicrotasks();

    expect(latestAudio.paused).toBe(false);
  });

  it('honors Resume clicked while a paused uncached seek target is still synthesizing', async () => {
    const longPage = Array.from(
      { length: 6 },
      (_, idx) =>
        `Zdanie numer ${idx + 1} zawiera wystarczająco dużo słów, aby podzielić stronę na kilka osobnych fragmentów audio.`
    ).join(' ');

    await act(async () => {
      root.render(
        <LocalAudiobook
          title="Testowa książka"
          unit="Strona"
          total={1}
          getPosition={() => 1}
          readText={() => longPage}
          onHighlight={() => {}}
          onPositionComplete={() => undefined}
        />
      );
    });
    await flushMicrotasks();

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Przeczytaj tę stronę"]'
        )!
        .click();
    });
    await flushMicrotasks();

    // Start playback on chunk 0, then pause.
    await act(async () => {
      latestWorker.resolveRequest(latestWorker.requests[0]?.id, 'chunk-0');
    });
    await flushMicrotasks();

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Pauza"]')!
        .click();
    });
    await flushMicrotasks();
    expect(latestAudio.paused).toBe(true);

    // While paused, seek to an uncached chunk at 80%.
    const slider = container.querySelector<HTMLInputElement>(
      '[data-audiobook-scrubber] input[type="range"]'
    )!;
    await act(async () => {
      setSliderValue(slider, 80);
    });
    await flushMicrotasks();

    const seekReq = latestWorker.requests.at(-1);
    expect(seekReq).toBeDefined();

    // Click Resume BEFORE the uncached chunk finishes synthesizing.
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Wznów odtwarzanie"]'
        )!
        .click();
    });
    await flushMicrotasks();

    // When synthesis completes, audio must automatically start playing.
    await act(async () => {
      latestWorker.resolveRequest(seekReq!.id, 'chunk-target');
    });
    await flushMicrotasks();

    expect(latestAudio.paused).toBe(false);
    expect(
      container.querySelector<HTMLButtonElement>('button[aria-label="Pauza"]')
    ).not.toBeNull();
  });

  it('ignores stale queued pause events from the previous clip when seeking to a cached chunk', async () => {
    const longPage = Array.from(
      { length: 6 },
      (_, idx) =>
        `Zdanie numer ${idx + 1} zawiera wystarczająco dużo słów, aby podzielić stronę na kilka osobnych fragmentów audio.`
    ).join(' ');

    await act(async () => {
      root.render(
        <LocalAudiobook
          title="Testowa książka"
          unit="Strona"
          total={1}
          getPosition={() => 1}
          readText={() => longPage}
          onHighlight={() => {}}
          onPositionComplete={() => undefined}
        />
      );
    });
    await flushMicrotasks();

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Przeczytaj tę stronę"]'
        )!
        .click();
    });
    await flushMicrotasks();

    // Resolve chunk 0 and prefetched chunk 1 so chunk 1 is cached.
    await act(async () => {
      latestWorker.resolveRequest(latestWorker.requests[0]?.id, 'chunk-0');
    });
    await flushMicrotasks();
    await act(async () => {
      latestWorker.resolveRequest(latestWorker.requests[1]?.id, 'chunk-1');
    });
    await flushMicrotasks();

    // Seek to cached chunk 1 (~25% of 6 equal-length chunks) while playing.
    const slider = container.querySelector<HTMLInputElement>(
      '[data-audiobook-scrubber] input[type="range"]'
    )!;
    await act(async () => {
      setSliderValue(slider, 25);
    });
    await flushMicrotasks();

    expect(latestAudio.paused).toBe(false);

    // Simulate a stale queued 'pause' event from chunk 0 arriving after chunk 1 already started playing.
    await act(async () => {
      latestAudio.dispatchEvent(new Event('pause'));
    });
    await flushMicrotasks();

    expect(latestAudio.paused).toBe(false);
    expect(
      container.querySelector<HTMLButtonElement>('button[aria-label="Pauza"]')
    ).not.toBeNull();
  });

  it('consumes pointerup after a hold-to-2x speed boost so double-tap read handlers do not fire', async () => {
    vi.useFakeTimers();
    const onPagePointerUp = vi.fn();

    try {
      await act(async () => {
        root.render(
          <div>
            <div data-reader-page onPointerUp={onPagePointerUp}>
              Treść strony
            </div>
            <LocalAudiobook
              title="Testowa książka"
              unit="Strona"
              total={1}
              getPosition={() => 1}
              readText={() => 'Pierwsze zdanie na stronie.'}
              onHighlight={() => {}}
              onPositionComplete={() => undefined}
            />
          </div>
        );
      });
      await flushMicrotasks();

      await act(async () => {
        container
          .querySelector<HTMLButtonElement>(
            'button[aria-label="Przeczytaj tę stronę"]'
          )!
          .click();
      });
      await flushMicrotasks();

      await act(async () => {
        latestWorker.resolveRequest(latestWorker.requests[0]?.id, 'chunk-0');
      });
      await flushMicrotasks();

      const page = container.querySelector<HTMLElement>('[data-reader-page]')!;
      vi.spyOn(page, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        right: 400,
        width: 400,
        top: 0,
        bottom: 600,
        height: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      // Hold in right-side boost zone past HOLD_BOOST_DELAY_MS (250ms).
      await act(async () => {
        page.dispatchEvent(
          Object.assign(new Event('pointerdown', { bubbles: true }), {
            isPrimary: true,
            pointerId: 7,
            pointerType: 'touch',
            clientX: 350,
            clientY: 200,
            button: 0,
          })
        );
        vi.advanceTimersByTime(260);
      });
      expect(latestAudio.playbackRate).toBe(2);

      // Releasing the hold must consume pointerup before it reaches the page handler.
      await act(async () => {
        page.dispatchEvent(
          Object.assign(
            new Event('pointerup', { bubbles: true, cancelable: true }),
            {
              isPrimary: true,
              pointerId: 7,
              pointerType: 'touch',
              clientX: 350,
              clientY: 200,
            }
          )
        );
      });
      expect(latestAudio.playbackRate).toBe(1);
      expect(onPagePointerUp).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('PDF narration navigation', () => {
  it('warns only when a scan is reached and never marks it as read', async () => {
    const complete = vi.fn();
    const pages = ['Widziałem prze-', 'wodnika.', '', 'Koniec.'];
    await act(async () =>
      root.render(
        <LocalAudiobook
          title="Test"
          unit="Strona"
          total={4}
          getPosition={() => 1}
          readText={(n) => pages[n - 1]}
          onHighlight={() => {}}
          onPositionComplete={complete}
        />
      )
    );
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Słuchaj książki"]')!
        .click()
    );
    const full = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Słuchaj całej książki')
    );
    await act(async () => full!.click());
    expect(latestWorker.requests[0]).toMatchObject({
      text: 'Widziałem',
      continues: true,
    });
    await act(async () => {
      latestWorker.autoResolve = true;
      latestWorker.resolveRequest(latestWorker.requests[0].id);
    });
    expect(latestWorker.requests[1].text).toBe('przewodnika.');
    await act(async () => latestAudio.finishClip());
    expect(container.textContent).not.toContain('OCR');
    await act(async () => latestAudio.finishClip());
    expect(container.textContent).toContain('Pominięto stronę 3 bez tekstu');
    await act(async () => latestAudio.finishClip());
    expect(complete.mock.calls).toEqual([[1], [2], [4]]);
  });

  it('keeps a pause across page changes and cancels superseded narration', async () => {
    const controls = { current: null } as React.RefObject<
      import('../components/LocalAudiobook').AudiobookControls | null
    >;
    const complete = vi.fn();
    await act(async () =>
      root.render(
        <LocalAudiobook
          ref={controls}
          title="Test"
          unit="Strona"
          total={3}
          getPosition={() => 1}
          readText={(n) => 'Strona ' + n + '.'}
          onHighlight={() => {}}
          onPositionComplete={complete}
        />
      )
    );
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Przeczytaj tę stronę"]'
        )!
        .click()
    );
    await act(async () =>
      latestWorker.resolveRequest(latestWorker.requests[0].id)
    );
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Pauza"]')!
        .click()
    );
    const oldWorker = latestWorker;
    await act(async () => controls.current!.goToPage(2));
    expect(oldWorker.terminated).toBe(true);
    await act(async () => controls.current!.goToPage(3));
    expect(latestWorker.requests[0].text).toBe('Strona 3.');
    await act(async () =>
      latestWorker.resolveRequest(latestWorker.requests[0].id)
    );
    expect(latestAudio.paused).toBe(true);
    expect(
      container
        .querySelector('input[type=range]')
        ?.getAttribute('aria-valuetext')
    ).toContain('Strona 3');
    expect(complete).not.toHaveBeenCalled();
  });
});
