import { buildExtractHtml, buildSetExtractHtml } from '../lib/collection-export';
import type { PokemonWithState } from '../lib/pokedex-list';
import type { TcgCardRow } from '../lib/tcg';

const TEST_STATS = { hp: 0, attack: 0, defense: 0, specialAttack: 0, specialDefense: 0, speed: 0 };

const sample: PokemonWithState[] = [
  { num: 1, name_fr: 'Bulbizarre', name_en: 'Bulbasaur', types: ['grass', 'poison'], sprite_url: 'https://sprite/1.png', evolvesFromNum: null, evolvesToNums: [], stats: TEST_STATS, description_fr: null, description_en: null, owned: true, collected: true },
  { num: 4, name_fr: 'Salamèche', name_en: 'Charmander', types: ['fire'], sprite_url: 'https://sprite/4.png', evolvesFromNum: null, evolvesToNums: [], stats: TEST_STATS, description_fr: null, description_en: null, owned: false, collected: false },
];

describe('buildExtractHtml', () => {
  it('shows real card art + set/rarity for owned Pokémon, sprite-only for missing ones', () => {
    const ownedImages = new Map([[1, 'https://card/1-small.png']]);
    const ownedCardInfo = new Map([[1, { setName: 'Base', rarity: 'Rare' }]]);
    const html = buildExtractHtml(sample, ownedImages, ownedCardInfo, 'fr', 'Gen 1');

    expect(html).toContain('https://card/1-small.png');
    expect(html).toContain('Bulbizarre');
    expect(html).toContain('#0001');
    expect(html).toContain('Base · Rare');

    expect(html).toContain('https://sprite/4.png');
    expect(html).toContain('Salamèche');
    expect(html).toContain('#0004');
    expect(html).toContain('class="cell missing"');
  });

  it('escapes HTML-unsafe characters in names', () => {
    const malicious: PokemonWithState[] = [
      { ...sample[0], name_fr: '<script>alert(1)</script>' },
    ];
    const html = buildExtractHtml(malicious, new Map(), new Map(), 'fr');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('uses the English title/legend when locale is en', () => {
    const html = buildExtractHtml(sample, new Map(), new Map(), 'en');
    expect(html).toContain('National Pokédex');
    expect(html).toContain('Missing');
  });
});

describe('buildSetExtractHtml', () => {
  const setCards: TcgCardRow[] = [
    { id: 'base1-1', name: 'Alakazam', set_id: 'base1', set_name: 'Base', card_number: '1', rarity: 'Rare Holo', image_small: 'https://card/base1-1.png', image_large: null, release_date: null, series: null, region: 'global' },
    { id: 'base1-2', name: 'Blastoise', set_id: 'base1', set_name: 'Base', card_number: '2', rarity: 'Rare Holo', image_small: 'https://card/base1-2.png', image_large: null, release_date: null, series: null, region: 'global' },
  ];

  it('shows every card\'s real art regardless of ownership, grayed out when missing', () => {
    const ownedIds = new Set(['base1-1']);
    const html = buildSetExtractHtml(setCards, ownedIds, 'Base');

    expect(html).toContain('https://card/base1-1.png');
    expect(html).toContain('class="cell owned"');
    expect(html).toContain('Rare Holo');

    // Missing card still gets its OWN real art (unlike the national Pokédex,
    // every card in a set is a known catalog entry regardless of ownership).
    expect(html).toContain('https://card/base1-2.png');
    expect(html).toContain('class="cell missing"');
    expect(html).toContain('Blastoise');
  });

  it('includes the set label as the document title', () => {
    const html = buildSetExtractHtml(setCards, new Set(), '🇯🇵 Silver Tempest Trainer Gallery');
    expect(html).toContain('Silver Tempest Trainer Gallery');
  });
});
