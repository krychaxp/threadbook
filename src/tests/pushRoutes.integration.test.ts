import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCreateSupabaseServerClient = vi.fn();
const mockClaimRequestQuota = vi.fn();
const mockGetVapidConfig = vi.fn();
const mockSendWebPushNotification = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => mockCreateSupabaseServerClient(),
}));

vi.mock('@/lib/requestQuota', () => ({
  claimRequestQuota: (...args: unknown[]) => mockClaimRequestQuota(...args),
}));

vi.mock('@/lib/webPushServer', () => ({
  getVapidConfig: () => mockGetVapidConfig(),
  sendWebPushNotification: (...args: unknown[]) =>
    mockSendWebPushNotification(...args),
}));

import { POST as postSubscription } from '@/app/api/push/subscriptions/route';
import { PATCH as patchPreferences } from '@/app/api/push/preferences/route';
import { POST as postTestPush } from '@/app/api/push/test/route';

const VALID_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-token-123';
const VALID_SUB = {
  endpoint: VALID_ENDPOINT,
  keys: {
    p256dh: 'p256dh-valid-key-123456',
    auth: 'auth-valid-key-123456',
  },
};

function jsonRequest(url: string, method: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('Push API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetVapidConfig.mockReturnValue({
      publicKey: 'pub',
      privateKey: 'priv',
      subject: 'mailto:test@example.com',
    });
    mockClaimRequestQuota.mockResolvedValue('allowed');
  });

  it('rejects unsupported push endpoint providers with 400', async () => {
    mockCreateSupabaseServerClient.mockResolvedValue({
      auth: {
        getUser: vi
          .fn()
          .mockResolvedValue({ data: { user: { id: 'u1' } }, error: null }),
      },
    });
    const res = await postSubscription(
      jsonRequest('https://app.test/api/push/subscriptions', 'POST', {
        ...VALID_SUB,
        endpoint: 'https://evil.example.com/push',
      })
    );
    expect(res.status).toBe(400);
  });

  it('returns 400 for invalid timezone in PATCH /api/push/preferences', async () => {
    mockCreateSupabaseServerClient.mockResolvedValue({
      auth: {
        getUser: vi
          .fn()
          .mockResolvedValue({ data: { user: { id: 'u1' } }, error: null }),
      },
    });
    const res = await patchPreferences(
      jsonRequest('https://app.test/api/push/preferences', 'PATCH', {
        timezone: 'Invalid/NoSuchZone',
      })
    );
    expect(res.status).toBe(400);
  });

  it('rejects anonymous users on POST /api/push/test with 401', async () => {
    mockCreateSupabaseServerClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'anon', is_anonymous: true } },
          error: null,
        }),
      },
    });
    const res = await postTestPush(
      new Request('https://app.test/api/push/test', { method: 'POST' })
    );
    expect(res.status).toBe(401);
  });

  it('removes expired subscriptions and returns 502 when none succeeded', async () => {
    const deleteIn = vi.fn().mockResolvedValue({ error: null });
    mockSendWebPushNotification.mockResolvedValue({ status: 'gone' });
    mockCreateSupabaseServerClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'u1', is_anonymous: false } },
          error: null,
        }),
      },
      from: (table: string) => {
        if (table === 'push_subscriptions') {
          return {
            select: () => ({
              eq: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: 's-expired',
                    endpoint: VALID_ENDPOINT,
                    p256dh: 'p',
                    auth: 'a',
                  },
                ],
                error: null,
              }),
            }),
            delete: () => ({
              eq: () => ({ in: deleteIn }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: vi
                    .fn()
                    .mockResolvedValue({ data: null, error: null }),
                }),
              }),
            }),
          }),
        };
      },
    });

    const res = await postTestPush(
      new Request('https://app.test/api/push/test', { method: 'POST' })
    );
    expect(res.status).toBe(502);
    expect(deleteIn).toHaveBeenCalledWith('id', ['s-expired']);
    expect(await res.json()).toMatchObject({ sent: 0, removed: 1 });
  });
});
