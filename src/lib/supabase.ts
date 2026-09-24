import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

/** Null when the build has no backend configured (or is a demo-only build) — the app then runs demo-only. */
const demoOnly = process.env.EXPO_PUBLIC_DEMO_ONLY === '1';

export const supabase =
  url && key && !demoOnly
    ? createClient(url, key, {
        auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
      })
    : null;
