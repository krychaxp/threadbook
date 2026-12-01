import { z } from 'zod';
import { isSupportedPushEndpoint } from '@/lib/pushEndpoint';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const subscribeSchema = z.object({
  endpoint: z.string().url().refine(isSupportedPushEndpoint, {
    message: 'Nieobsługiwany dostawca powiadomień Push.',
  }),
  keys: z.object({
    p256dh: z.string().trim().min(10).max(512),
    auth: z.string().trim().min(10).max(256),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z.string().url(),
});

export async function POST(request: Request): Promise<Response> {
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
  if (authError || !user) {
    return Response.json(
      { error: 'Zaloguj się, aby włączyć powiadomienia.' },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Nieprawidłowe dane żądania.' },
      { status: 400 }
    );
  }

  const parsed = subscribeSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: 'Nieprawidłowy format subskrypcji Push.' },
      { status: 400 }
    );
  }

  const userAgent = request.headers.get('user-agent')?.slice(0, 300) ?? null;

  const { data, error } = await supabase.rpc('upsert_push_subscription', {
    p_endpoint: parsed.data.endpoint,
    p_p256dh: parsed.data.keys.p256dh,
    p_auth: parsed.data.keys.auth,
    p_user_agent: userAgent,
  });

  if (error) {
    return Response.json(
      { error: error.message || 'Nie udało się zapisać subskrypcji.' },
      { status: 500 }
    );
  }

  return Response.json(
    { ok: true, id: data },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function DELETE(request: Request): Promise<Response> {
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
  if (authError || !user) {
    return Response.json({ error: 'Wymagane logowanie.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Nieprawidłowe dane żądania.' },
      { status: 400 }
    );
  }

  const parsed = unsubscribeSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: 'Nieprawidłowy adres subskrypcji.' },
      { status: 400 }
    );
  }

  const { error } = await supabase
    .from('push_subscriptions')
    .delete()
    .eq('user_id', user.id)
    .eq('endpoint', parsed.data.endpoint);

  if (error) {
    return Response.json(
      { error: error.message || 'Nie udało się usunąć subskrypcji.' },
      { status: 500 }
    );
  }

  return Response.json(
    { ok: true },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
