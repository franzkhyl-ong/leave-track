import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getEnv } from '@/lib/env';

/**
 * Supabase Auth, used only to send and check sign-in codes (ADR-LeaveTrack-E003). Server-side
 * only: no browser client, no Supabase session kept — LeaveTrack issues its own session
 * (lib/data/sessions.ts). Returns `null` when sign-in isn't configured, so callers fail closed.
 */
export function getAuthClient(): SupabaseClient | null {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = getEnv();
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Whether sign-in can work here — for the page to say so before anyone tries. */
export function isSignInConfigured(): boolean {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = getEnv();
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}
