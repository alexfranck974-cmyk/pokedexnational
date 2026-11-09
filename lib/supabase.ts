import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL!;
const anon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!;

const nativeStorage = {
  getItem: (k: string) => SecureStore.getItemAsync(k),
  setItem: (k: string, v: string) => SecureStore.setItemAsync(k, v),
  removeItem: (k: string) => SecureStore.deleteItemAsync(k),
};

export const supabase = createClient(url, anon, {
  auth: {
    storage: Platform.OS === 'web' ? undefined : nativeStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === 'web',
  },
});

// PostgREST caps any single request at 1000 rows by default — a plain
// `.select()` with no `.range()` silently truncates past that, no error,
// which for a long-running collection grows into exactly the kind of bug
// that looks like "the app forgot my card": once a user's total ledger rows
// (user_owned_cards, user_cards, user_wishlist, ...) cross 1000, anything
// freshly added lands past the cutoff of an unordered query and just never
// shows as owned — confirmed 2026-11-08 against a real account sitting at
// 1265 user_owned_cards rows. Any query reading a user's FULL table (not
// scoped to one card/dex_num/set, where the natural bound stays well under
// 1000) should page through with this instead of calling `.select()` once.
const PAGE_SIZE = 1000;

export async function fetchAllRows<T>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const all: T[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await buildQuery(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < PAGE_SIZE) return all;
    from += PAGE_SIZE;
  }
}
