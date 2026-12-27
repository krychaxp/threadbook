import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  usePwaInstall,
  type BeforeInstallPromptEvent,
} from '../lib/usePwaInstall';

function stubMatchMedia({
  mobileOrTablet = false,
  standalone = false,
}: {
  mobileOrTablet?: boolean;
  standalone?: boolean;
}) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes('standalone')
        ? standalone
        : query.includes('1024px') || query.includes('coarse')
          ? mobileOrTablet
          : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function stubNavigatorFields(fields: {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  install?: (() => Promise<unknown>) | undefined;
}) {
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined || key === 'install' || key === 'standalone') {
      Object.defineProperty(navigator, key, { configurable: true, value });
    }
  }
}

function createBeforeInstallPromptEvent(
  outcome: 'accepted' | 'dismissed'
): BeforeInstallPromptEvent & { prompt: ReturnType<typeof vi.fn> } {
  const event = new Event('beforeinstallprompt') as BeforeInstallPromptEvent & {
    prompt: ReturnType<typeof vi.fn>;
  };
  event.prompt = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(event, 'userChoice', {
    configurable: true,
    value: Promise.resolve({ outcome, platform: 'web' }),
  });
  return event;
}

type HookState = ReturnType<typeof usePwaInstall>;

let container: HTMLDivElement;
let root: Root;
const stateRef: { current: HookState | null } = { current: null };

function Harness({
  onNotify,
  onState,
}: {
  onNotify?: (kind: 'success' | 'error' | 'info', text: string) => void;
  onState: (state: HookState) => void;
}) {
  const state = usePwaInstall({ onNotify });
  useEffect(() => {
    onState(state);
  }, [onState, state]);
  return null;
}

function getLatest(): HookState {
  if (!stateRef.current) throw new Error('Harness not mounted');
  return stateRef.current;
}

function renderHarness(
  onNotify?: (kind: 'success' | 'error' | 'info', text: string) => void
) {
  return (
    <Harness
      onNotify={onNotify}
      onState={(state) => {
        stateRef.current = state;
      }}
    />
  );
}

const originalUserAgent = navigator.userAgent;
const originalPlatform = navigator.platform;
const originalMaxTouchPoints = navigator.maxTouchPoints;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  stubNavigatorFields({
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
    standalone: false,
    install: undefined,
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Reflect.deleteProperty(navigator, 'standalone');
  Reflect.deleteProperty(navigator, 'install');
  stubNavigatorFields({
    userAgent: originalUserAgent,
    platform: originalPlatform,
    maxTouchPoints: originalMaxTouchPoints,
  });
  vi.unstubAllGlobals();
});

describe('usePwaInstall', () => {
  it.each([
    ['desktop viewport', { mobileOrTablet: false, standalone: false }, true],
    ['standalone PWA', { mobileOrTablet: true, standalone: true }, false],
  ])(
    'suppresses install on %s even when beforeinstallprompt fires',
    async (_label, media, isDesktop) => {
      stubMatchMedia(media);
      if (isDesktop) {
        stubNavigatorFields({
          userAgent:
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          platform: 'Linux x86_64',
          maxTouchPoints: 0,
        });
      }

      await act(async () => root.render(renderHarness()));
      await act(async () => {
        window.dispatchEvent(createBeforeInstallPromptEvent('accepted'));
      });

      expect(getLatest().canInstall).toBe(false);
    }
  );

  it('captures beforeinstallprompt on mobile, prompts once, and clears on acceptance or appinstalled', async () => {
    stubMatchMedia({ mobileOrTablet: true, standalone: false });
    const onNotify = vi.fn();

    await act(async () => root.render(renderHarness(onNotify)));
    const promptEvent = createBeforeInstallPromptEvent('accepted');
    await act(async () => {
      window.dispatchEvent(promptEvent);
    });
    expect(getLatest().canInstall).toBe(true);
    expect(getLatest().installMode).toBe('beforeinstallprompt');

    await act(async () => {
      await getLatest().triggerInstall();
    });
    expect(promptEvent.prompt).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith('success', expect.any(String));
    expect(getLatest().canInstall).toBe(false);

    // External installation clears deferred prompt state immediately
    await act(async () => {
      window.dispatchEvent(createBeforeInstallPromptEvent('dismissed'));
    });
    expect(getLatest().canInstall).toBe(true);
    await act(async () => {
      window.dispatchEvent(new Event('appinstalled'));
    });
    expect(getLatest().canInstall).toBe(false);
  });

  it('prefers navigator.install(), tracks pending state, and remains retryable after AbortError', async () => {
    stubMatchMedia({ mobileOrTablet: true, standalone: false });
    let rejectInstall: ((reason?: unknown) => void) | undefined;
    const installMock = vi
      .fn<() => Promise<unknown>>()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectInstall = reject;
          })
      )
      .mockResolvedValueOnce(undefined);
    stubNavigatorFields({ install: installMock });
    const onNotify = vi.fn();

    await act(async () => root.render(renderHarness(onNotify)));
    expect(getLatest().canInstall).toBe(true);
    expect(getLatest().installMode).toBe('web-install');

    let firstAttempt: Promise<void> | undefined;
    await act(async () => {
      firstAttempt = getLatest().triggerInstall();
    });
    expect(installMock).toHaveBeenCalledTimes(1);
    expect(getLatest().installing).toBe(true);

    // Duplicate click while pending is ignored
    await act(async () => {
      void getLatest().triggerInstall();
    });
    expect(installMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      const abortError = new Error('Canceled');
      abortError.name = 'AbortError';
      rejectInstall?.(abortError);
      await firstAttempt;
    });
    expect(getLatest().installing).toBe(false);
    expect(getLatest().canInstall).toBe(true);

    await act(async () => {
      await getLatest().triggerInstall();
    });
    expect(installMock).toHaveBeenCalledTimes(2);
    expect(onNotify).toHaveBeenCalledWith('success', expect.any(String));
    expect(getLatest().canInstall).toBe(false);
  });

  it('detects iPadOS (MacIntel with touch points) as iOS install mode even on wide screens', async () => {
    stubMatchMedia({ mobileOrTablet: false, standalone: false });
    stubNavigatorFields({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
      standalone: false,
    });

    await act(async () => root.render(renderHarness()));
    expect(getLatest().canInstall).toBe(true);
    expect(getLatest().installMode).toBe('ios');
  });
});
