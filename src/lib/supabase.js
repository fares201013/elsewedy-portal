import { createClient } from '@supabase/supabase-js';

// Project: elsewedy-procurement (Supabase, eu-central-1).
// The publishable key is meant to live in the browser: every table is
// protected by row level security, so it only allows what the signed-in
// user's role permits. Override both with Vite env vars if needed.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://kmxquprotcaptiukgcms.supabase.co';
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_EH3qiwFh3zt6it0QZ7RF6w_3TslL4rH';
export const AUTH_STORAGE_KEY = 'volt-auth';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: AUTH_STORAGE_KEY },
});
