import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

export function getSupabaseClient(config?: {
  url?: string;
  anonKey?: string;
}): SupabaseClient | null {
  const url = String(config?.url || import.meta.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = String(config?.anonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!url || !anonKey) {
    return null;
  }

  const key = `${url}::${anonKey}`;
  if (cachedClient && cachedKey === key) {
    return cachedClient;
  }

  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  cachedKey = key;
  return cachedClient;
}

export async function signOutSupabase(): Promise<void> {
  if (!cachedClient) return;
  try {
    await cachedClient.auth.signOut();
  } catch {
    // Ignore client-side Supabase signout errors; backend session is still revoked
  }
}
