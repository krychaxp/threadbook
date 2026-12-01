import { sendNotification } from 'web-push';
import { env } from '@/utils/env';
import { isSupportedPushEndpoint } from './pushEndpoint';
import { getConfiguredSiteOrigin } from './siteOrigin';
import type { PushNotificationPayload } from './pushMessages';

export interface StoredPushSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export type PushSendResult =
  | { status: 'sent' }
  | { status: 'gone' }
  | { status: 'failed'; statusCode?: number; message: string };

export function getVapidConfig(): VapidConfig | null {
  const isTest = process.env.NODE_ENV === 'test';
  const publicKey = (
    isTest
      ? process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
      : env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  )?.trim();
  const privateKey = (
    isTest ? process.env.VAPID_PRIVATE_KEY : env.VAPID_PRIVATE_KEY
  )?.trim();
  const subject =
    (isTest ? process.env.VAPID_SUBJECT : env.VAPID_SUBJECT)?.trim() ||
    getConfiguredSiteOrigin();

  if (!publicKey || !privateKey || !subject) return null;
  return { publicKey, privateKey, subject };
}

export async function sendWebPushNotification(
  subscription: Pick<StoredPushSubscription, 'endpoint' | 'p256dh' | 'auth'>,
  payload: PushNotificationPayload,
  vapid: VapidConfig,
  ttlSeconds = 60 * 60 * 12
): Promise<PushSendResult> {
  if (!isSupportedPushEndpoint(subscription.endpoint)) {
    return {
      status: 'failed',
      message: 'Nieobsługiwany adres subskrypcji Push.',
    };
  }

  try {
    await sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.p256dh,
          auth: subscription.auth,
        },
      },
      JSON.stringify(payload),
      {
        TTL: ttlSeconds,
        urgency: 'normal',
        vapidDetails: {
          subject: vapid.subject,
          publicKey: vapid.publicKey,
          privateKey: vapid.privateKey,
        },
      }
    );
    return { status: 'sent' };
  } catch (error) {
    const statusCode =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number((error as { statusCode?: unknown }).statusCode)
        : undefined;

    if (statusCode === 404 || statusCode === 410) {
      return { status: 'gone' };
    }

    return {
      status: 'failed',
      statusCode: Number.isFinite(statusCode) ? statusCode : undefined,
      message:
        error instanceof Error ? error.message : 'Błąd wysyłki Web Push.',
    };
  }
}
