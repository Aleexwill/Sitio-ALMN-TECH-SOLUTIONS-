import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Valores públicos por diseño: la seguridad la dan las políticas RLS de la base.
const SUPABASE_URL = 'https://jdfvgxwoyaqitdkvwyfd.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_cGWFGQZ6cE2Spq8B2q5YJQ_lC7AEQh9';

let client: SupabaseClient | undefined;

/** Cliente de Supabase para el navegador (sesión guardada en localStorage). */
export function supabase(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return client;
}
