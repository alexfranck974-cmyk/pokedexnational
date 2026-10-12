import type { PokemonWithState } from './pokedex-list';
import type { TcgCardRow } from './tcg';
import type { Locale } from './locale';
import { getName } from './i18n';

// Standalone HTML documents for expo-print (native) / window.print() (web) —
// see callers (app/(app)/(tabs)/pokedex.tsx, app/(app)/pinned-set/[setId].tsx)
// for why this can't be a React component: Print.printToFileAsync's WebView
// and the web print path both just want a plain HTML string, not anything
// tied to the app's own render tree. Fixed, theme-independent palette on
// purpose (white bg/dark text/one red accent) — this is meant to be printed
// or read by someone without the app, so it shouldn't follow whatever
// dark/light palette the exporting user happens to have active. No app
// fonts/local assets either (both expo-print's iOS WebView and the web print
// path only reliably load network URLs, which is all the card art/sprites
// already are).

const EXTRACT_CSS = `
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, Helvetica, Arial, sans-serif;
    color: #1a1a1a; background: #ffffff; margin: 0; padding: 0;
  }
  .header { margin-bottom: 16px; border-bottom: 2px solid #d81f3b; padding-bottom: 10px; }
  .title { font-size: 22px; font-weight: 700; color: #d81f3b; }
  .subtitle { font-size: 14px; color: #444; margin-top: 2px; }
  .count { font-size: 13px; color: #444; margin-top: 4px; }
  .legend { font-size: 11px; color: #666; margin-top: 6px; }
  .legend span { margin-right: 14px; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 4px; margin-right: 4px; }
  .dot.owned { background: #2f9e52; }
  .dot.missing { background: #999; }
  .grid { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
  .cell {
    width: 100px; text-align: center; break-inside: avoid; page-break-inside: avoid;
    border: 1px solid #e5e5e5; border-radius: 6px; padding: 6px 4px;
  }
  .cell.missing .art { filter: grayscale(100%) opacity(0.45); }
  .cell .art { width: 72px; height: 72px; object-fit: contain; }
  .cell .num { font-size: 9px; color: #888; font-family: monospace; margin-top: 2px; }
  .cell .name { font-size: 11px; font-weight: 600; margin-top: 1px; }
  .cell.missing .name, .cell.missing .num { color: #999; }
  .cell .meta { font-size: 8px; color: #2f9e52; margin-top: 2px; }
  .footer { margin-top: 20px; padding-top: 10px; border-top: 1px solid #e5e5e5; font-size: 10px; color: #999; text-align: center; }
`;

function documentShell(locale: 'fr' | 'en', title: string, headerHtml: string, cellsHtml: string, generatedWith: string): string {
  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>${EXTRACT_CSS}</style>
</head>
<body>
  ${headerHtml}
  <div class="grid">${cellsHtml}</div>
  <div class="footer">${generatedWith} Pokedexnational — pokedexnational.vercel.app</div>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export interface ExportOwnedCardInfo {
  setName?: string | null;
  rarity?: string | null;
}

// National Pokédex extract — pokedex.tsx exports whatever its current
// filters show (`items`), not every Pokémon that exists.
export function buildExtractHtml(
  items: PokemonWithState[],
  ownedImages: Map<number, string>,
  ownedCardInfo: Map<number, ExportOwnedCardInfo>,
  locale: Locale,
  subtitle?: string,
): string {
  const isEn = locale === 'en';
  const ownedCount = items.filter(p => p.owned).length;
  const pct = items.length > 0 ? Math.round((ownedCount / items.length) * 100) : 0;
  const date = new Date().toLocaleDateString(isEn ? 'en-US' : 'fr-FR');

  const cells = items.map(p => {
    const name = escapeHtml(getName(p, locale));
    const num = `#${String(p.num).padStart(4, '0')}`;
    if (p.owned) {
      const art = ownedImages.get(p.num) ?? p.sprite_url;
      const info = ownedCardInfo.get(p.num);
      const meta = info?.setName ? escapeHtml([info.setName, info.rarity].filter(Boolean).join(' · ')) : '';
      return `<div class="cell owned">
        <img class="art" src="${escapeHtml(art)}" />
        <div class="num">${num}</div>
        <div class="name">${name}</div>
        ${meta ? `<div class="meta">${meta}</div>` : ''}
      </div>`;
    }
    return `<div class="cell missing">
      <img class="art" src="${escapeHtml(p.sprite_url)}" />
      <div class="num">${num}</div>
      <div class="name">${name}</div>
    </div>`;
  }).join('\n');

  const title = isEn ? 'National Pokédex' : 'Pokédex national';
  const legendOwned = isEn ? 'Owned' : 'Possédée';
  const legendMissing = isEn ? 'Missing' : 'Manquante';
  const generatedWith = isEn ? 'Generated with' : 'Généré avec';

  const header = `<div class="header">
    <div class="title">${title}</div>
    ${subtitle ? `<div class="subtitle">${escapeHtml(subtitle)}</div>` : ''}
    <div class="count">${ownedCount} / ${items.length} (${pct}%) · ${date}</div>
    <div class="legend">
      <span><span class="dot owned"></span>${legendOwned}</span>
      <span><span class="dot missing"></span>${legendMissing}</span>
    </div>
  </div>`;

  return documentShell(locale, title, header, cells, generatedWith);
}

// TCG set/extension extract (app/(app)/pinned-set/[setId].tsx) — every card
// in a set is a known catalog entry regardless of ownership (unlike the
// national Pokédex, where a "missing" Pokémon has no specific print to show
// yet), so missing cards show their own real art grayed out instead of a
// generic placeholder — more useful for "here's exactly what I'm missing".
export function buildSetExtractHtml(
  cards: TcgCardRow[],
  ownedIds: Set<string>,
  setLabel: string,
  locale: 'fr' | 'en' = 'fr',
): string {
  const isEn = locale === 'en';
  const ownedCount = cards.filter(c => ownedIds.has(c.id)).length;
  const pct = cards.length > 0 ? Math.round((ownedCount / cards.length) * 100) : 0;
  const date = new Date().toLocaleDateString(isEn ? 'en-US' : 'fr-FR');

  const cells = cards.map(c => {
    const owned = ownedIds.has(c.id);
    const name = escapeHtml(c.name);
    const num = `#${c.card_number}`;
    return `<div class="cell ${owned ? 'owned' : 'missing'}">
      <img class="art" src="${escapeHtml(c.image_small)}" />
      <div class="num">${num}</div>
      <div class="name">${name}</div>
      ${owned && c.rarity ? `<div class="meta">${escapeHtml(c.rarity)}</div>` : ''}
    </div>`;
  }).join('\n');

  const title = escapeHtml(setLabel);
  const legendOwned = isEn ? 'Owned' : 'Possédée';
  const legendMissing = isEn ? 'Missing' : 'Manquante';
  const generatedWith = isEn ? 'Generated with' : 'Généré avec';

  const header = `<div class="header">
    <div class="title">${title}</div>
    <div class="count">${ownedCount} / ${cards.length} (${pct}%) · ${date}</div>
    <div class="legend">
      <span><span class="dot owned"></span>${legendOwned}</span>
      <span><span class="dot missing"></span>${legendMissing}</span>
    </div>
  </div>`;

  return documentShell(locale, title, header, cells, generatedWith);
}
