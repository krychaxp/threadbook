import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BottomNav } from '../components/BottomNav';
import { InstallAppModal } from '../components/InstallAppModal';
import {
  usePwaInstall,
  type BeforeInstallPromptEvent,
} from '../lib/usePwaInstall';

interface MockMatchMediaOptions {
  mobileOrTablet?: boolean;
  standalone?: boolean;
}

function stubMatchMedia({
  mobileOrTablet = false,
  standalone = false,
}: MockMatchMediaOptions) {
  const listeners = new Map<string, Set<() => void>>();

  const mock = vi.fn((query: string) => {
    const matches = query.includes('standalone')
      ? standalone
      : query.includes('1024px') || query.includes('coarse')
        ? mobileOrTablet
        : false;

    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: (_type: string, cb: () => void) => {
        const set = listeners.get(query) ?? new Set();
        set.add(cb);
        listeners.set(query, set);
      },
      removeEventListener: (_type: string, cb: () => void) => {
        listeners.get(query)?.delete(cb);
      },
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList;
  });

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: mock,
  });

  return mock;
}

function stubNavigatorFields(fields: {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  install?: (() => Promise<unknown>) | undefined;
}) {
  if (fields.userAgent !== undefined) {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: fields.userAgent,
    });
  }
  if (fields.platform !== undefined) {
    Object.defineProperty(navigator, 'platform', {
      configurable: true,
      value: fields.platform,
    });
  }
  if (fields.maxTouchPoints !== undefined) {
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      value: fields.maxTouchPoints,
    });
  }
  if ('standalone' in fields) {
    Object.defineProperty(navigator, 'standalone', {
      configurable: true,
      value: fields.standalone,
    });
  }
  if ('install' in fields) {
    Object.defineProperty(navigator, 'install', {
      configurable: true,
      value: fields.install,
    });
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

function PwaInstallHarness({
  onNotify,
}: {
  onNotify?: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const {
    canInstall,
    installMode,
    installing,
    iosGuideOpen,
    triggerInstall,
    closeIosGuide,
  } = usePwaInstall({ onNotify });

  return (
    <>
      <BottomNav
        isLibrary={true}
        isProfile={false}
        isPdfReader={false}
        addBookOpen={false}
        hasActiveFilters={false}
        canInstallApp={canInstall}
        isInstallingApp={installing}
        installUsesDialog={installMode === 'ios'}
        onHome={vi.fn()}
        onOpenProfile={vi.fn()}
        onInstallApp={() => {
          void triggerInstall();
        }}
      />
      <InstallAppModal open={iosGuideOpen} onClose={closeIosGuide} />
    </>
  );
}

let container: HTMLDivElement;
let root: Root;

const originalUserAgent = navigator.userAgent;
const originalPlatform = navigator.platform;
const originalMaxTouchPoints = navigator.maxTouchPoints;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      queueMicrotask(() => this.dispatchEvent(new Event('close')));
    },
  });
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
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  Reflect.deleteProperty(navigator, 'standalone');
  Reflect.deleteProperty(navigator, 'install');
  stubNavigatorFields({
    userAgent: originalUserAgent,
    platform: originalPlatform,
    maxTouchPoints: originalMaxTouchPoints,
  });
  vi.unstubAllGlobals();
});

describe('PWA install button in BottomNav', () => {
  it('hides the install button on desktop viewports even when beforeinstallprompt fires', async () => {
    stubMatchMedia({ mobileOrTablet: false, standalone: false });
    stubNavigatorFields({
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      platform: 'Linux x86_64',
      maxTouchPoints: 0,
    });

    await act(async () => {
      root.render(<PwaInstallHarness />);
    });

    await act(async () => {
      window.dispatchEvent(createBeforeInstallPromptEvent('accepted'));
    });

    expect(container.querySelectorAll('nav a, nav button')).toHaveLength(2);
    expect(
      container.querySelector('[aria-label="Pobierz aplikację"]')
    ).toBeNull();
  });

  it('hides the install button when already running as a standalone PWA', async () => {
    stubMatchMedia({ mobileOrTablet: true, standalone: true });

    await act(async () => {
      root.render(<PwaInstallHarness />);
    });

    await act(async () => {
      window.dispatchEvent(createBeforeInstallPromptEvent('accepted'));
    });

    expect(container.querySelectorAll('nav a, nav button')).toHaveLength(2);
    expect(
      container.querySelector('[aria-label="Pobierz aplikację"]')
    ).toBeNull();
  });

  it('hides the install button on mobile browsers without Web Install API, beforeinstallprompt, or iOS', async () => {
    stubMatchMedia({ mobileOrTablet: true, standalone: false });

    await act(async () => {
      root.render(<PwaInstallHarness />);
    });

    expect(container.querySelectorAll('nav a, nav button')).toHaveLength(2);
    expect(
      container.querySelector('[aria-label="Pobierz aplikację"]')
    ).toBeNull();
  });

  it('shows Pobierz on mobile/tablet after beforeinstallprompt, prompts once, and hides after acceptance', async () => {
    stubMatchMedia({ mobileOrTablet: true, standalone: false });
    const onNotify = vi.fn();

    await act(async () => {
      root.render(<PwaInstallHarness onNotify={onNotify} />);
    });

    const promptEvent = createBeforeInstallPromptEvent('accepted');
    await act(async () => {
      window.dispatchEvent(promptEvent);
    });

    const navItems = container.querySelectorAll('nav a, nav button');
    expect(navItems).toHaveLength(3);

    const installButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Pobierz aplikację"]'
    );
    expect(installButton).not.toBeNull();
    expect(installButton?.textContent).toContain('Pobierz');
    expect(installButton?.getAttribute('aria-haspopup')).toBeNull();

    await act(async () => {
      installButton?.click();
    });

    expect(promptEvent.prompt).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith(
      'success',
      'Aplikacja ThreadBook została zainstalowana.'
    );
    expect(
      container.querySelector('[aria-label="Pobierz aplikację"]')
    ).toBeNull();
  });

  it('hides Pobierz immediately when the browser fires appinstalled', async () => {
    stubMatchMedia({ mobileOrTablet: true, standalone: false });

    await act(async () => {
      root.render(<PwaInstallHarness />);
    });

    await act(async () => {
      window.dispatchEvent(createBeforeInstallPromptEvent('dismissed'));
    });
    expect(
      container.querySelector('[aria-label="Pobierz aplikację"]')
    ).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event('appinstalled'));
    });
    expect(
      container.querySelector('[aria-label="Pobierz aplikację"]')
    ).toBeNull();
  });

  it('prefers navigator.install(), uses aria-disabled while pending, and keeps button available after AbortError', async () => {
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

    await act(async () => {
      root.render(<PwaInstallHarness onNotify={onNotify} />);
    });

    const installButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Pobierz aplikację"]'
    );
    expect(installButton).not.toBeNull();

    await act(async () => {
      installButton?.click();
    });

    expect(installMock).toHaveBeenCalledTimes(1);
    expect(installButton?.disabled).toBe(false);
    expect(installButton?.getAttribute('aria-disabled')).toBe('true');

    await act(async () => {
      const abortError = new Error('Canceled');
      abortError.name = 'AbortError';
      rejectInstall?.(abortError);
    });

    // Cancellation keeps the button available for retry.
    const retryButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Pobierz aplikację"]'
    );
    expect(retryButton).not.toBeNull();
    expect(retryButton?.getAttribute('aria-disabled')).toBeNull();

    await act(async () => {
      retryButton?.click();
    });

    expect(installMock).toHaveBeenCalledTimes(2);
    expect(onNotify).toHaveBeenCalledWith(
      'success',
      'Aplikacja ThreadBook została zainstalowana.'
    );
    expect(
      container.querySelector('[aria-label="Pobierz aplikację"]')
    ).toBeNull();
  });

  it('shows Pobierz on iPadOS even on wide screens and opens the iOS install guide modal', async () => {
    stubMatchMedia({ mobileOrTablet: false, standalone: false });
    stubNavigatorFields({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
      standalone: false,
    });

    await act(async () => {
      root.render(<PwaInstallHarness />);
    });

    const installButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Pobierz aplikację"]'
    );
    expect(installButton).not.toBeNull();
    expect(installButton?.getAttribute('aria-haspopup')).toBe('dialog');

    const dialog = container.querySelector('dialog');
    expect(dialog?.open).toBe(false);

    await act(async () => {
      installButton?.click();
    });

    expect(dialog?.open).toBe(true);
    expect(dialog?.textContent).toContain('Dodaj do ekranu początkowego');

    const closeBtn = dialog?.querySelector<HTMLButtonElement>(
      '[aria-label="Zamknij instrukcję instalacji"]'
    );
    await act(async () => {
      closeBtn?.click();
    });

    expect(dialog?.open).toBe(false);
  });
});
