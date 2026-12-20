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

import {
  DELETE as deleteSubscription,
  POST as postSubscription,
} from '@/app/api/push/subscriptions/route';
import {
  GET as getPreferences,
  PATCH as patchPreferences,
} from '@/app/api/push/preferences/route';
import { POST as postTestPush } from '@/app/api/push/test/route';

const VALID_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-token-123';
const VALID_SUB = {
  endpoint: VALID_ENDPOINT,
  keys: {
    p256dh: 'p256dh-valid-key-123456',
    auth: 'auth-valid-key-123456',
  },
};

function jsonRequest(
  url: string,
  method: string,
  body: unknown,
  headers?: HeadersInit
) {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('Push API integration tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetVapidConfig.mockReturnValue({
      publicKey: 'pub',
      privateKey: 'priv',
      subject: 'mailto:test@example.com',
    });
    mockClaimRequestQuota.mockResolvedValue('allowed');
  });

  describe('/api/push/subscriptions', () => {
    it('returns 503 when Supabase is not configured', async () => {
      mockCreateSupabaseServerClient.mockResolvedValue(null);
      const res = await postSubscription(
        jsonRequest(
          'https://app.test/api/push/subscriptions',
          'POST',
          VALID_SUB
        )
      );
      expect(res.status).toBe(503);
    });

    it('returns 401 when user is unauthenticated', async () => {
      mockCreateSupabaseServerClient.mockResolvedValue({
        auth: {
          getUser: vi
            .fn()
            .mockResolvedValue({ data: { user: null }, error: null }),
        },
      });
      const res = await postSubscription(
        jsonRequest(
          'https://app.test/api/push/subscriptions',
          'POST',
          VALID_SUB
        )
      );
      expect(res.status).toBe(401);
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

    it('upserts valid subscription and sets Cache-Control: no-store', async () => {
      const rpc = vi.fn().mockResolvedValue({ data: 'sub-1', error: null });
      mockCreateSupabaseServerClient.mockResolvedValue({
        auth: {
          getUser: vi
            .fn()
            .mockResolvedValue({ data: { user: { id: 'u1' } }, error: null }),
        },
        rpc,
      });

      const res = await postSubscription(
        jsonRequest(
          'https://app.test/api/push/subscriptions',
          'POST',
          VALID_SUB,
          {
            'user-agent': 'TestBrowser/1.0',
          }
        )
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(await res.json()).toEqual({ ok: true, id: 'sub-1' });
      expect(rpc).toHaveBeenCalledWith('upsert_push_subscription', {
        p_endpoint: VALID_ENDPOINT,
        p_p256dh: VALID_SUB.keys.p256dh,
        p_auth: VALID_SUB.keys.auth,
        p_user_agent: 'TestBrowser/1.0',
      });
    });

    it('deletes subscription scoped to user_id and endpoint', async () => {
      const eqEndpoint = vi.fn().mockResolvedValue({ error: null });
      const eqUser = vi.fn().mockReturnValue({ eq: eqEndpoint });
      mockCreateSupabaseServerClient.mockResolvedValue({
        auth: {
          getUser: vi
            .fn()
            .mockResolvedValue({ data: { user: { id: 'u1' } }, error: null }),
        },
        from: () => ({ delete: () => ({ eq: eqUser }) }),
      });

      const res = await deleteSubscription(
        jsonRequest('https://app.test/api/push/subscriptions', 'DELETE', {
          endpoint: VALID_ENDPOINT,
        })
      );
      expect(res.status).toBe(200);
      expect(eqUser).toHaveBeenCalledWith('user_id', 'u1');
      expect(eqEndpoint).toHaveBeenCalledWith('endpoint', VALID_ENDPOINT);
    });
  });

  describe('/api/push/preferences', () => {
    it('returns 400 for invalid timezone in PATCH', async () => {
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

    it('returns merged preferences and learned auto hour on GET', async () => {
      mockCreateSupabaseServerClient.mockResolvedValue({
        auth: {
          getUser: vi
            .fn()
            .mockResolvedValue({ data: { user: { id: 'u1' } }, error: null }),
        },
        from: (table: string) => {
          if (table === 'user_notification_preferences') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      enabled: true,
                      schedule_mode: 'auto',
                      reminder_hour: 20,
                      timezone: 'Europe/Warsaw',
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: vi.fn().mockResolvedValue({ count: 2, error: null }),
            }),
          };
        },
        rpc: vi.fn().mockResolvedValue({
          data: [{ effective_hour: 19, sample_days: 5 }],
          error: null,
        }),
      });

      const res = await getPreferences();
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(await res.json()).toEqual({
        enabled: true,
        scheduleMode: 'auto',
        reminderHour: 20,
        effectiveReminderHour: 19,
        learnedSampleDays: 5,
        timezone: 'Europe/Warsaw',
        deviceCount: 2,
      });
    });
  });

  describe('/api/push/test', () => {
    it('returns 503 when VAPID keys are missing', async () => {
      mockGetVapidConfig.mockReturnValue(null);
      const res = await postTestPush(
        new Request('https://app.test/api/push/test', { method: 'POST' })
      );
      expect(res.status).toBe(503);
    });

    it('rejects anonymous users with 401', async () => {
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

    it('returns 429 with Retry-After when quota is limited', async () => {
      mockClaimRequestQuota.mockResolvedValue('limited');
      mockCreateSupabaseServerClient.mockResolvedValue({
        auth: {
          getUser: vi.fn().mockResolvedValue({
            data: { user: { id: 'u1', is_anonymous: false } },
            error: null,
          }),
        },
        from: () => ({
          select: () => ({
            eq: vi.fn().mockResolvedValue({
              data: [
                { id: 's1', endpoint: VALID_ENDPOINT, p256dh: 'p', auth: 'a' },
              ],
              error: null,
            }),
          }),
        }),
      });

      const res = await postTestPush(
        new Request('https://app.test/api/push/test', { method: 'POST' })
      );
      expect(res.status).toBe(429);
      expect(res.headers.get('Retry-After')).toBe('60');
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
});
