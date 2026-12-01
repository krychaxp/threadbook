'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isIosDevice, isStandalonePwa } from './pushClient';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
}

type NavigatorWithInstall = Navigator & {
  install?: () => Promise<unknown>;
};

export type PwaInstallMode =
  | 'web-install'
  | 'beforeinstallprompt'
  | 'ios'
  | null;

const MOBILE_OR_TABLET_MEDIA_QUERY = '(max-width: 1024px), (pointer: coarse)';
const STANDALONE_MEDIA_QUERY = '(display-mode: standalone)';

function hasWebInstallApi(): boolean {
  if (typeof navigator === 'undefined') return false;
  const protoInstall =
    typeof Navigator !== 'undefined' &&
    typeof (Navigator.prototype as NavigatorWithInstall).install === 'function';
  const instanceInstall =
    typeof (navigator as NavigatorWithInstall).install === 'function';
  return protoInstall || instanceInstall;
}

function matchesMediaQuery(query: string): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia(query).matches;
}

function isMobileOrTabletDevice(): boolean {
  return isIosDevice() || matchesMediaQuery(MOBILE_OR_TABLET_MEDIA_QUERY);
}

interface UsePwaInstallOptions {
  onNotify?: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export interface UsePwaInstallResult {
  canInstall: boolean;
  installMode: PwaInstallMode;
  installing: boolean;
  iosGuideOpen: boolean;
  triggerInstall: () => Promise<void>;
  closeIosGuide: () => void;
}

export function usePwaInstall({
  onNotify,
}: UsePwaInstallOptions = {}): UsePwaInstallResult {
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const [isMobileOrTablet, setIsMobileOrTablet] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [supportsWebInstall, setSupportsWebInstall] = useState(false);
  const [hasDeferredPrompt, setHasDeferredPrompt] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [installedViaWebInstall, setInstalledViaWebInstall] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const updateEnvironment = () => {
      setIsMobileOrTablet(isMobileOrTabletDevice());
      setIsStandalone(isStandalonePwa());
      setSupportsWebInstall(hasWebInstallApi());
      setIsIos(isIosDevice());
    };

    updateEnvironment();

    const mobileMql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(MOBILE_OR_TABLET_MEDIA_QUERY)
        : null;
    const standaloneMql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia(STANDALONE_MEDIA_QUERY)
        : null;

    const handleMediaChange = () => updateEnvironment();

    const handleBeforeInstallPrompt = (event: Event) => {
      const installEvent = event as BeforeInstallPromptEvent;
      if (typeof installEvent.prompt !== 'function') return;
      installEvent.preventDefault();
      deferredPromptRef.current = installEvent;
      setHasDeferredPrompt(true);
    };

    const handleAppInstalled = () => {
      deferredPromptRef.current = null;
      setHasDeferredPrompt(false);
      setIsStandalone(true);
      setIosGuideOpen(false);
    };

    mobileMql?.addEventListener('change', handleMediaChange);
    standaloneMql?.addEventListener('change', handleMediaChange);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      mobileMql?.removeEventListener('change', handleMediaChange);
      standaloneMql?.removeEventListener('change', handleMediaChange);
      window.removeEventListener(
        'beforeinstallprompt',
        handleBeforeInstallPrompt
      );
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  let installMode: PwaInstallMode = null;
  if (isMobileOrTablet && !isStandalone && !installedViaWebInstall) {
    if (supportsWebInstall) {
      installMode = 'web-install';
    } else if (hasDeferredPrompt) {
      installMode = 'beforeinstallprompt';
    } else if (isIos) {
      installMode = 'ios';
    }
  }

  const closeIosGuide = useCallback(() => {
    setIosGuideOpen(false);
  }, []);

  const triggerInstall = useCallback(async () => {
    if (installing || !installMode) return;

    if (installMode === 'ios') {
      setIosGuideOpen(true);
      return;
    }

    setInstalling(true);
    try {
      if (installMode === 'web-install') {
        const nav = navigator as NavigatorWithInstall;
        if (typeof nav.install !== 'function') return;
        // Call directly from the click handler to retain transient user activation.
        await nav.install();
        setInstalledViaWebInstall(true);
        onNotify?.('success', 'Aplikacja ThreadBook została zainstalowana.');
        return;
      }

      const promptEvent = deferredPromptRef.current;
      deferredPromptRef.current = null;
      setHasDeferredPrompt(false);
      if (!promptEvent) return;

      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        onNotify?.('success', 'Aplikacja ThreadBook została zainstalowana.');
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        // User canceled the prompt; keep the install action available to retry.
        return;
      }
      onNotify?.('error', 'Nie udało się uruchomić instalacji aplikacji.');
      console.error(error);
    } finally {
      setInstalling(false);
    }
  }, [installMode, installing, onNotify]);

  return {
    canInstall: installMode !== null,
    installMode,
    installing,
    iosGuideOpen,
    triggerInstall,
    closeIosGuide,
  };
}
