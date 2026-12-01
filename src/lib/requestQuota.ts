import { createSupabaseAdminClient } from './supabase/admin';

export async function claimRequestQuota(
  operation: 'quiz' | 'push_test',
  userId: string
): Promise<'allowed' | 'limited' | 'unavailable'> {
  const supabase = createSupabaseAdminClient();
  if (!supabase) return 'unavailable';

  const { data, error } = await supabase.rpc('claim_request_quota', {
    p_operation: operation,
    p_user_id: userId,
  });
  if (error || data === null) return 'unavailable';
  return data ? 'allowed' : 'limited';
}
