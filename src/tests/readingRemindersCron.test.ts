import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  deleteIn: vi.fn(),
  updatePayloads: vi.fn(),
  updateEq: vi.fn(),
  releaseEq: vi.fn(),
  sendWebPushNotification: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createSupabaseAdminClient: mocks.createSupabaseAdminClient,
}));

vi.mock('@/lib/webPushServer', async () => {
  const actual = await vi.importActual<typeof import('@/lib/webPushServer')>(
    '@/lib/webPushServer'
  );
  return {
    ...actual,
    sendWebPushNotification: mocks.sendWebPushNotification,
  };
});

import { POST } from '@/app/api/cron/reading-reminders/route';

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  vi.resetAllMocks();
  process.env.CRON_SECRET = 'super-secret-cron-token-1234567890';
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'test-vapid-public-key';
  process.env.VAPID_PRIVATE_KEY = 'test-vapid-private-key';
  process.env.VAPID_SUBJECT = 'mailto:test@example.com';

  mocks.deleteIn.mockResolvedValue({ error: null });
  mocks.releaseEq.mockResolvedValue({ error: null });
  mocks.updateEq.mockReturnValue({
    error: null,
    eq: mocks.releaseEq,
  });
  mocks.createSupabaseAdminClient.mockReturnValue({
    rpc: mocks.rpc,
    from: (table: string) => {
      if (table === 'push_subscriptions') {
        return {
          delete: () => ({ in: mocks.deleteIn }),
        };
      }
      if (table === 'user_notification_preferences') {
        return {
          update: (payload: Record<string, unknown>) => {
            mocks.updatePayloads(payload);
            return { eq: mocks.updateEq };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  });
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe('POST /api/cron/reading-reminders', () => {
  it('returns 401 when bearer secret is missing or invalid', async () => {
    const res = await POST(
      new Request('https://example.com/api/cron/reading-reminders', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong-token' },
      })
    );
    expect(res.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('returns 503 when server secrets are not configured', async () => {
    delete process.env.VAPID_PRIVATE_KEY;
    const res = await POST(
      new Request('https://example.com/api/cron/reading-reminders', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.CRON_SECRET}`,
        },
      })
    );
    expect(res.status).toBe(503);
  });

  it('delivers reminders, removes 410 subscriptions, and marks only successfully notified users', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          user_id: 'user-1',
          local_today: '2026-11-21',
          current_streak: 4,
          days_inactive: 1,
          reminder_kind: 'primary',
          last_book_id: 'book-1',
          last_book_title: 'Diuna',
          subscriptions: [
            {
              id: 'sub-live',
              endpoint: 'https://push.example/live',
              p256dh: 'p256dh-1',
              auth: 'auth-1',
            },
            {
              id: 'sub-gone',
              endpoint: 'https://push.example/gone',
              p256dh: 'p256dh-2',
              auth: 'auth-2',
            },
          ],
        },
        {
          user_id: 'user-2',
          local_today: '2026-11-21',
          current_streak: 0,
          days_inactive: 3,
          reminder_kind: 'primary',
          last_book_id: null,
          last_book_title: null,
          subscriptions: [
            {
              id: 'sub-dead-only',
              endpoint: 'https://push.example/dead',
              p256dh: 'p256dh-3',
              auth: 'auth-3',
            },
          ],
        },
      ],
      error: null,
    });

    mocks.sendWebPushNotification.mockImplementation(
      async (sub: { endpoint: string }) => {
        if (sub.endpoint.endsWith('/live')) return { status: 'sent' };
        return { status: 'gone' };
      }
    );

    const res = await POST(
      new Request('https://example.com/api/cron/reading-reminders', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.CRON_SECRET}`,
        },
      })
    );

    expect(res.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_due_smart_reminder_candidates',
      { p_now: expect.any(String) }
    );
    const json = (await res.json()) as {
      ok: boolean;
      checked: number;
      sentUsers: number;
      removedSubscriptions: number;
      failedDeliveries: number;
    };
    expect(json).toEqual({
      ok: true,
      checked: 2,
      sentUsers: 1,
      removedSubscriptions: 2,
      failedDeliveries: 0,
    });

    expect(mocks.deleteIn).toHaveBeenCalledTimes(1);
    const [deleteCol, deleteIds] = mocks.deleteIn.mock.calls[0] as [
      string,
      string[],
    ];
    expect(deleteCol).toBe('id');
    expect(deleteIds.sort()).toEqual(['sub-dead-only', 'sub-gone']);
    expect(mocks.updateEq).toHaveBeenCalledTimes(1);
    expect(mocks.updateEq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(mocks.updatePayloads).toHaveBeenCalledWith(
      expect.objectContaining({
        last_notified_local_date: '2026-11-21',
      })
    );
  });

  it.each(['sent', 'failed', 'already-claimed'] as const)(
    'handles the daily 23:00 reminder when delivery is %s',
    async (outcome) => {
      const expiresAt = new Date(Date.now() + 45 * 60 * 1000).toISOString();
      mocks.rpc
        .mockResolvedValueOnce({
          data: [
            {
              user_id: 'user-rescue',
              local_today: '2026-11-21',
              current_streak: 0,
              days_inactive: 40,
              reminder_kind: 'rescue',
              last_book_id: 'book-7',
              last_book_title: 'Lalka',
              subscriptions: [
                {
                  id: 'sub-r1',
                  endpoint: 'https://fcm.googleapis.com/fcm/send/rescue-1',
                  p256dh: 'p256dh-r1',
                  auth: 'auth-r1',
                },
              ],
            },
          ],
          error: null,
        })
        .mockResolvedValueOnce({
          data: outcome === 'already-claimed' ? null : expiresAt,
          error: null,
        });
      mocks.sendWebPushNotification.mockResolvedValue({ status: outcome });

      const res = await POST(
        new Request('https://example.com/api/cron/reading-reminders', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.CRON_SECRET}`,
          },
        })
      );

      expect(res.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith('claim_daily_reading_reminder', {
        p_user_id: 'user-rescue',
        p_local_today: '2026-11-21',
        p_now: expect.any(String),
      });
      if (outcome === 'already-claimed') {
        expect(mocks.sendWebPushNotification).not.toHaveBeenCalled();
      } else {
        expect(mocks.sendWebPushNotification).toHaveBeenCalledWith(
          expect.objectContaining({
            endpoint: 'https://fcm.googleapis.com/fcm/send/rescue-1',
          }),
          expect.objectContaining({
            tag: 'threadbook-streak-rescue',
            url: '/#book=book-7',
          }),
          expect.any(Object),
          expect.any(Number)
        );
        const ttl = mocks.sendWebPushNotification.mock.calls[0][3] as number;
        expect(ttl).toBeGreaterThan(0);
        expect(ttl).toBeLessThanOrEqual(45 * 60);
      }
      if (outcome === 'failed') {
        expect(mocks.updatePayloads).toHaveBeenCalledWith({
          last_rescue_notified_at: null,
          last_rescue_notified_local_date: null,
        });
        expect(mocks.updateEq).toHaveBeenCalledWith('user_id', 'user-rescue');
        expect(mocks.releaseEq).toHaveBeenCalledWith(
          'last_rescue_notified_at',
          mocks.rpc.mock.calls[1][1].p_now
        );
      } else {
        expect(mocks.updatePayloads).not.toHaveBeenCalled();
      }
      expect(await res.json()).toMatchObject({
        sentUsers: outcome === 'sent' ? 1 : 0,
        failedDeliveries: outcome === 'failed' ? 1 : 0,
      });
    }
  );
});
