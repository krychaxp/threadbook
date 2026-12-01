import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { env } from '@/utils/env';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  buildReminderNotification,
  type ReminderKind,
} from '@/lib/pushMessages';
import { getVapidConfig, sendWebPushNotification } from '@/lib/webPushServer';

export const runtime = 'nodejs';

const subscriptionItemSchema = z.object({
  id: z.string().min(1),
  endpoint: z.string().url(),
  p256dh: z.string().min(1),
  auth: z.string().min(1),
});

const subscriptionsArraySchema = z.array(subscriptionItemSchema);

function getCronSecret(): string | null {
  const raw =
    process.env.NODE_ENV === 'test' ? process.env.CRON_SECRET : env.CRON_SECRET;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function isAuthorized(request: Request, expectedSecret: string): boolean {
  const header = request.headers.get('authorization');
  if (!header || !header.startsWith('Bearer ')) return false;
  const provided = header.slice('Bearer '.length).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let index = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (index < items.length) {
        const current = items[index++];
        await worker(current);
      }
    }
  );
  await Promise.all(workers);
}

async function handleCron(request: Request): Promise<Response> {
  const expectedSecret = getCronSecret();
  const vapid = getVapidConfig();
  const admin = createSupabaseAdminClient();

  if (!expectedSecret || !vapid || !admin) {
    return Response.json(
      { error: 'Brak wymaganej konfiguracji serwera dla crona powiadomień.' },
      { status: 503 }
    );
  }

  if (!isAuthorized(request, expectedSecret)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const nowIso = new Date().toISOString();
  const { data: candidates, error } = await admin.rpc(
    'get_due_smart_reminder_candidates',
    { p_now: nowIso }
  );

  if (error) {
    return Response.json(
      { error: error.message || 'Błąd pobierania odbiorców przypomnień.' },
      { status: 500 }
    );
  }

  const rows = candidates ?? [];
  const expiredSubscriptionIds: string[] = [];
  const notifiedPrimaryUsers: Array<{
    userId: string;
    localToday: string;
  }> = [];
  let sentUsers = 0;
  let failedDeliveries = 0;
  let failedReminderUpdates = 0;

  await runWithConcurrency(rows, 8, async (candidate) => {
    const parsedSubs = subscriptionsArraySchema.safeParse(
      candidate.subscriptions
    );
    if (!parsedSubs.success || parsedSubs.data.length === 0) return;

    const reminderKind: ReminderKind =
      candidate.reminder_kind === 'rescue' ? 'rescue' : 'primary';

    const payload = buildReminderNotification({
      currentStreak: candidate.current_streak,
      daysInactive: candidate.days_inactive,
      lastBookId: candidate.last_book_id,
      lastBookTitle: candidate.last_book_title,
      reminderKind,
    });

    let claimTime: string | undefined;
    let expiresAt: string | null = null;
    if (reminderKind === 'rescue') {
      claimTime = new Date().toISOString();
      const { data: claimedExpiration, error: claimError } = await admin.rpc(
        'claim_daily_reading_reminder',
        {
          p_user_id: candidate.user_id,
          p_local_today: candidate.local_today,
          p_now: claimTime,
        }
      );
      if (claimError) {
        failedReminderUpdates++;
        return;
      }
      if (!claimedExpiration) return;
      expiresAt = claimedExpiration;
    }

    let deliveredForUser = false;
    for (const sub of parsedSubs.data) {
      const ttlSeconds = expiresAt
        ? Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)
        : undefined;
      if (ttlSeconds !== undefined && ttlSeconds < 1) break;
      const result = await sendWebPushNotification(
        sub,
        payload,
        vapid,
        ttlSeconds
      );
      if (result.status === 'sent') {
        deliveredForUser = true;
      } else if (result.status === 'gone') {
        expiredSubscriptionIds.push(sub.id);
      } else {
        failedDeliveries++;
      }
    }

    if (deliveredForUser) sentUsers++;

    if (claimTime) {
      if (!deliveredForUser) {
        const { error: releaseError } = await admin
          .from('user_notification_preferences')
          .update({
            last_rescue_notified_at: null,
            last_rescue_notified_local_date: null,
          })
          .eq('user_id', candidate.user_id)
          .eq('last_rescue_notified_at', claimTime);
        if (releaseError) failedReminderUpdates++;
      }
    } else if (deliveredForUser) {
      notifiedPrimaryUsers.push({
        userId: candidate.user_id,
        localToday: candidate.local_today,
      });
    }
  });

  if (expiredSubscriptionIds.length > 0) {
    await admin
      .from('push_subscriptions')
      .delete()
      .in('id', expiredSubscriptionIds);
  }

  if (notifiedPrimaryUsers.length > 0) {
    await Promise.all(
      notifiedPrimaryUsers.map(({ userId, localToday }) =>
        admin
          .from('user_notification_preferences')
          .update({
            last_notified_at: nowIso,
            last_notified_local_date: localToday,
            updated_at: nowIso,
          })
          .eq('user_id', userId)
      )
    );
  }

  if (failedReminderUpdates > 0) {
    return Response.json(
      { error: 'Błąd zapisu przypomnienia o 23:00.', failedReminderUpdates },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  return Response.json(
    {
      ok: true,
      checked: rows.length,
      sentUsers,
      failedDeliveries,
      removedSubscriptions: expiredSubscriptionIds.length,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: Request): Promise<Response> {
  return handleCron(request);
}

export async function GET(request: Request): Promise<Response> {
  return handleCron(request);
}
