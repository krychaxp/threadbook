'use client';

import { env } from '@/utils/env';
import { PUSH_SW_PATH } from './legacyStorage';

export type PushSupportState =
  | 'supported'
  | 'ios-requires-pwa'
  | 'unsupported'
  | 'unconfigured';

export function getVapidPublicKey(): string | null {
  const raw =
    process.env.NODE_ENV === 'test'
      ? process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
      : env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isClassicIos = /iPad|iPhone|iPod/.test(ua);
  const isIpadOs =
    navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isClassicIos || isIpadOs;
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const navStandalone = Boolean(
    (navigator as Navigator & { standalone?: boolean }).standalone
  );
  return mediaStandalone || navStandalone;
}

export function getPushSupportState(): PushSupportState {
  if (typeof window === 'undefined') return 'unsupported';
  if (!getVapidPublicKey()) return 'unconfigured';

  if (isIosDevice() && !isStandalonePwa()) {
    return 'ios-requires-pwa';
  }

  const hasApis =
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  return hasApis ? 'supported' : 'unsupported';
}

export function urlBase64ToUint8Array(
  base64String: string
): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function getPushServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  const registrations = await navigator.serviceWorker.getRegistrations();
  for (const reg of registrations) {
    const scriptUrl =
      reg.active?.scriptURL ??
      reg.waiting?.scriptURL ??
      reg.installing?.scriptURL;
    if (scriptUrl) {
      try {
        if (new URL(scriptUrl).pathname === PUSH_SW_PATH) return reg;
      } catch {
        if (scriptUrl.endsWith(PUSH_SW_PATH)) return reg;
      }
    }
  }
  return null;
}

export async function ensurePushServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('Ta przeglądarka nie obsługuje Service Workerów.');
  }
  const existing = await getPushServiceWorkerRegistration();
  if (existing) {
    await navigator.serviceWorker.ready;
    return existing;
  }
  const registration = await navigator.serviceWorker.register(PUSH_SW_PATH, {
    scope: '/',
    updateViaCache: 'none',
  });
  await navigator.serviceWorker.ready;
  return registration;
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  try {
    const registration = await getPushServiceWorkerRegistration();
    if (!registration?.pushManager) return null;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeCurrentDeviceToPush(): Promise<PushSubscription> {
  const publicKey = getVapidPublicKey();
  if (!publicKey) {
    throw new Error('Powiadomienia Push nie są skonfigurowane na serwerze.');
  }
  if (getPushSupportState() !== 'supported') {
    throw new Error('Ta przeglądarka nie obsługuje powiadomień Push.');
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    throw new Error(
      'Brak zgody na powiadomienia. Zezwól na powiadomienia w ustawieniach przeglądarki.'
    );
  }

  const registration = await ensurePushServiceWorker();
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }

  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!subscription.endpoint || !p256dh || !auth) {
    throw new Error('Przeglądarka zwróciła niekompletną subskrypcję Push.');
  }

  const response = await fetch('/api/push/subscriptions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      keys: { p256dh, auth },
    }),
  });

  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(
      data?.error || 'Nie udało się zapisać subskrypcji powiadomień.'
    );
  }

  return subscription;
}

export async function unsubscribeCurrentDeviceFromPush(): Promise<void> {
  const subscription = await getCurrentPushSubscription();
  if (!subscription) return;

  const endpoint = subscription.endpoint;
  try {
    await fetch('/api/push/subscriptions', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Best-effort server cleanup (e.g. offline sign-out).
  }

  try {
    await subscription.unsubscribe();
  } catch {
    // Ignore local unsubscribe failure.
  }
}
