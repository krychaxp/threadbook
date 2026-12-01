import { z } from 'zod';
import { claimRequestQuota } from '@/lib/requestQuota';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getVapidConfig, sendWebPushNotification } from '@/lib/webPushServer';

export const runtime = 'nodejs';

const testPushSchema = z
  .object({
    endpoint: z.string().url().optional(),
  })
  .optional();

export async function POST(request: Request): Promise<Response> {
  const vapid = getVapidConfig();
  if (!vapid) {
    return Response.json(
      { error: 'Klucze VAPID nie są skonfigurowane na serwerze.' },
      { status: 503 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return Response.json(
      { error: 'Brak konfiguracji Supabase na serwerze.' },
      { status: 503 }
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user || user.is_anonymous) {
    return Response.json({ error: 'Wymagane logowanie.' }, { status: 401 });
  }

  const rawBody: unknown = request.body
    ? await request.json().catch(() => null)
    : undefined;
  const parsed = testPushSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json(
      { error: 'Nieprawidłowe dane żądania.' },
      { status: 400 }
    );
  }
  const targetEndpoint = parsed.data?.endpoint;

  let query = supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', user.id);
  if (targetEndpoint) {
    query = query.eq('endpoint', targetEndpoint);
  }

  const { data: subscriptions, error } = await query;
  if (error) {
    return Response.json(
      { error: 'Nie udało się odczytać subskrypcji Push.' },
      { status: 500 }
    );
  }
  if (!subscriptions || subscriptions.length === 0) {
    return Response.json(
      { error: 'Brak aktywnej subskrypcji Push na tym urządzeniu.' },
      { status: 404 }
    );
  }

  const quota = await claimRequestQuota('push_test', user.id);
  if (quota === 'limited') {
    return Response.json(
      { error: 'Limit powiadomień testowych. Spróbuj ponownie za minutę.' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }
  if (quota === 'unavailable') {
    return Response.json(
      { error: 'Powiadomienia testowe są chwilowo niedostępne.' },
      { status: 503 }
    );
  }

  const { data: lastBook } = await supabase
    .from('user_books')
    .select('book_id, title')
    .eq('user_id', user.id)
    .order('last_read_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const payload = {
    title: '🔥 Powiadomienia ThreadBook działają!',
    body: lastBook
      ? `Tak będzie wyglądać przypomnienie o „${lastBook.title}”.`
      : 'Tak będą wyglądać Twoje codzienne przypomnienia o czytaniu.',
    url: lastBook ? `/#book=${encodeURIComponent(lastBook.book_id)}` : '/',
    tag: 'threadbook-test-notification',
  };

  let sent = 0;
  const expiredIds: string[] = [];

  for (const sub of subscriptions) {
    const result = await sendWebPushNotification(sub, payload, vapid);
    if (result.status === 'sent') {
      sent++;
    } else if (result.status === 'gone') {
      expiredIds.push(sub.id);
    }
  }

  if (expiredIds.length > 0) {
    await supabase
      .from('push_subscriptions')
      .delete()
      .eq('user_id', user.id)
      .in('id', expiredIds);
  }

  if (sent === 0) {
    return Response.json(
      {
        error:
          expiredIds.length > 0
            ? 'Subskrypcja wygasła — włącz powiadomienia ponownie.'
            : 'Nie udało się wysłać powiadomienia testowego.',
        sent,
        removed: expiredIds.length,
      },
      { status: 502 }
    );
  }

  return Response.json(
    { ok: true, sent, removed: expiredIds.length },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
