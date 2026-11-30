import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const {
  SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  POKEMON_TCG_API_KEY,
} = process.env;

const url = SUPABASE_URL ?? EXPO_PUBLIC_SUPABASE_URL;
if (!url || !SUPABASE_SERVICE_ROLE_KEY || !POKEMON_TCG_API_KEY) {
  throw new Error('Missing env vars — see .env.example');
}

const supabase = createClient(url, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

interface TcgCard {
  id: string;
  name: string;
  supertype: string;
  subtypes?: string[];
  types?: string[];
  nationalPokedexNumbers?: number[];
  set: { id: string; name: string; series: string; releaseDate: string; images?: { symbol?: string; logo?: string } };
  number: string;
  rarity?: string;
  artist?: string;
  images: { small: string; large?: string };
  cardmarket?: {
    updatedAt?: string;
    prices?: { trendPrice?: number; averageSellPrice?: number; lowPrice?: number };
  };
  tcgplayer?: { prices?: Record<string, unknown> };
}

// pokemontcg.io's tcgplayer.prices keys → our finish vocabulary (lib/collection.ts's
// OwnedCardFinish). 1st-edition variants still count as "normal"/"holo" prints for
// this purpose — we don't track 1st-edition-ness as its own finish. Kept in sync
// with the identical helper in sync-tcg-finishes.ts.
function finishesFromPriceKeys(keys: string[]): string[] {
  const finishes = new Set<string>();
  for (const key of keys) {
    if (key === 'normal' || key === 'unlimited' || key === '1stEditionNormal') finishes.add('normal');
    if (key === 'holofoil' || key === 'unlimitedHolofoil' || key === '1stEditionHolofoil') finishes.add('holo');
    if (key === 'reverseHolofoil') finishes.add('reverse_holo');
  }
  return Array.from(finishes);
}

const PAGE_SIZE = 250;

const MAX_RETRIES = 5;
// A page that still fails after fetchPage's own 5 retries isn't necessarily gone for
// good — pokemontcg.io has sustained flaky windows (bursts of 500/502/503 across
// unrelated pages) that no amount of immediate retrying gets past. These sweeps
// re-attempt the leftovers after a real cooldown, giving that window time to clear,
// instead of leaving a silently incomplete sync (see sync-tcgdex-cards.ts, same fix
// for the same failure class).
const RETRY_SWEEPS = 3;
const SWEEP_COOLDOWN_MS = 8000;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function fetchPage(page: number): Promise<{ data: TcgCard[]; totalCount: number }> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(
        `https://api.pokemontcg.io/v2/cards?pageSize=${PAGE_SIZE}&page=${page}`,
        { headers: { 'X-Api-Key': POKEMON_TCG_API_KEY! } },
      );
      if (res.ok) return res.json();
      if (res.status >= 500 || res.status === 429) {
        const backoff = 2 ** attempt * 500;
        console.warn(`Page ${page} attempt ${attempt}: ${res.status}, retrying in ${backoff}ms`);
        await sleep(backoff);
        continue;
      }
      throw new Error(`Fetch page ${page} → ${res.status} (non-retriable)`);
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES) {
        const backoff = 2 ** attempt * 500;
        console.warn(`Page ${page} attempt ${attempt} threw, retrying in ${backoff}ms:`, err);
        await sleep(backoff);
      }
    }
  }
  throw lastErr ?? new Error(`Fetch page ${page} exhausted retries`);
}

function toRow(c: TcgCard) {
  const dex = c.nationalPokedexNumbers?.find(n => n >= 1 && n <= 1025) ?? null;
  return {
    id: c.id,
    name: c.name,
    supertype: c.supertype,
    subtypes: c.subtypes ?? null,
    types: c.types ?? null,
    dex_num: dex,
    set_id: c.set.id,
    set_name: c.set.name,
    card_number: c.number,
    rarity: c.rarity ?? null,
    artist: c.artist ?? null,
    image_small: c.images.small,
    image_large: c.images.large ?? null,
    release_date: c.set.releaseDate ?? null,
    series: c.set.series ?? null,
    set_symbol: c.set.images?.symbol ?? null,
    set_logo: c.set.images?.logo ?? null,
    cardmarket_trend_eur: c.cardmarket?.prices?.trendPrice ?? null,
    cardmarket_avg_eur: c.cardmarket?.prices?.averageSellPrice ?? null,
    cardmarket_low_eur: c.cardmarket?.prices?.lowPrice ?? null,
    cardmarket_updated_at: c.cardmarket?.updatedAt ? new Date(c.cardmarket.updatedAt).toISOString() : null,
    available_finishes: (() => {
      const keys = Object.keys(c.tcgplayer?.prices ?? {});
      return keys.length ? finishesFromPriceKeys(keys) : null;
    })(),
    updated_at: new Date().toISOString(),
  };
}

async function processPage(page: number): Promise<{ data: TcgCard[]; totalCount: number }> {
  const { data, totalCount } = await fetchPage(page);
  const rows = data.map(toRow);
  if (rows.length) {
    const { error } = await supabase.from('tcg_cards').upsert(rows, { onConflict: 'id' });
    if (error) throw error;
  }
  return { data, totalCount };
}

async function main() {
  let page = 1;
  let total = Infinity;
  let done = 0;
  let failedPages: number[] = [];
  while (done < total) {
    try {
      const { data, totalCount } = await processPage(page);
      total = totalCount;
      done += data.length;
      console.log(`Page ${page}: ${data.length} cards processed (${done}/${total})`);
    } catch (err) {
      // The upstream API is retried per-page already (see fetchPage); if a page still
      // exhausts retries, skip it rather than aborting the whole sync — the retry
      // sweeps below pick up any skipped pages once the flaky window clears.
      console.error(`Page ${page} failed after all retries, skipping:`, err instanceof Error ? err.message : err);
      failedPages.push(page);
      done += PAGE_SIZE;
    }
    page++;
  }
  console.log(`Done. Total processed: ~${done}.`);

  for (let sweep = 1; sweep <= RETRY_SWEEPS && failedPages.length > 0; sweep++) {
    console.log(`\nRetry sweep ${sweep}/${RETRY_SWEEPS} for ${failedPages.length} page(s), cooling down ${SWEEP_COOLDOWN_MS}ms...`);
    await sleep(SWEEP_COOLDOWN_MS);
    const stillFailed: number[] = [];
    for (const p of failedPages) {
      try {
        const { data } = await processPage(p);
        console.log(`  Page ${p}: recovered, ${data.length} cards processed`);
      } catch (err) {
        console.error(`  Page ${p} failed again:`, err instanceof Error ? err.message : err);
        stillFailed.push(p);
      }
    }
    failedPages = stillFailed;
  }

  if (failedPages.length) {
    console.error(`\n${failedPages.length} page(s) still failing after ${RETRY_SWEEPS} retry sweeps: ${failedPages.join(', ')}`);
    process.exit(1);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
