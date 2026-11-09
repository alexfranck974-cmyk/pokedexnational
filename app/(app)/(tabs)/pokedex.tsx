import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, RefreshControl, ActivityIndicator, Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { buildExtractHtml } from '@/lib/collection-export';
import { toast } from '@/lib/toast';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { useLocalSearchParams, useRouter } from 'expo-router';
import pokedexData from '@/data/pokedex.json';
import type { Pokemon, PokemonType } from '@/lib/types';
import { useSession } from '@/lib/auth';
import { useUserDex, useOwnedCardImages, useWishedDexNums, useAllOwnedCardsDetailed, useOwnedDexNums } from '@/lib/collection';
import { useTcgIndex, useTcgSets, useTcgRarities } from '@/lib/tcg-index';
import { applyPokedexPipeline, pokemonLocateMatch } from '@/lib/pokedex-list';
import { withReturnTo, safeDecodeURIComponent } from '@/lib/navigation';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import type { StatusFilter, SortKey } from '@/lib/pokedex-list';
import { PokedexGrid } from '@/components/PokedexGrid';
import { PokedexPager } from '@/components/PokedexPager';
import { usePokedexViewMode } from '@/lib/pokedex-view-mode';
import { PokedexSectionTabs, sectionIndex, hrefToSection, useSectionSwipeGesture } from '@/components/PokedexSectionTabs';
import { GestureDetector } from 'react-native-gesture-handler';
import { SlideTransition } from '@/components/SlideTransition';
import { SearchFilterBar } from '@/components/SearchFilterBar';
import { ProgressRing } from '@/components/ProgressRing';
import { CardZoomModal } from '@/components/CardZoomModal';
import { RefreshButton } from '@/components/RefreshButton';
import { CaptureEffect, type CaptureEvent } from '@/components/CaptureEffect';
import { checkTypeMilestones } from '@/lib/type-milestones';
import { getTypeLabel } from '@/lib/types-colors';
import { setFlagLabel } from '@/lib/tcg-set-labels';
import { eurFormatter } from '@/lib/trades';
import { getName } from '@/lib/i18n';
import { useLocale, useT } from '@/lib/locale';
import { useTheme, useThemedStyles, radius, spacing, fonts } from '@/lib/theme';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { useTabBarVisibility } from '@/lib/tab-bar-visibility';
import { getPokedexViewState, setPokedexViewState } from '@/lib/pokedex-view-state';

const POKEDEX = pokedexData as Pokemon[];

export default function PokedexScreen() {
  const router = useRouter();
  const { newCard, from, locate } = useLocalSearchParams<{ newCard?: string; from?: string; locate?: string }>();
  const { session } = useSession();
  const userId = session?.user.id;
  const { colors, heroGradient, heroText: heroTextColor, heroTextMuted, heroSurfaceActive, heroTrack } = useTheme();
  const { locale } = useLocale();
  const t = useT();
  const { refreshing, onRefresh } = usePullToRefresh();
  const styles = useThemedStyles((colors, shadow) => ({
    screen: { flex: 1, backgroundColor: colors.bg },
    hero: {
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md,
      padding: spacing.md, borderRadius: radius.lg, margin: spacing.md, marginBottom: spacing.sm, ...shadow.sm,
    },
    heroText: { flex: 1, gap: 2 },
    heroTitle: { fontSize: 13, fontFamily: fonts.display, color: heroTextColor },
    heroCount: { fontSize: 20, fontFamily: fonts.monoBold, color: heroTextColor },
    heroFilter: { fontSize: 11, fontFamily: fonts.body, color: heroTextMuted },
    heroValue: { fontSize: 12, fontFamily: fonts.monoBold, color: heroTextMuted },
    center: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const },
  }));
  const { data: owned = new Set<number>(), refetch: refetchOwned, isLoading: dexLoading } = useUserDex(userId);
  const { data: collectedDex = new Set<number>() } = useOwnedDexNums(userId);
  const { data: ownedImages = new Map<number, string>(), refetch: refetchOwnedImages } = useOwnedCardImages(userId);
  const { data: ownedCardsDetailed = [] } = useAllOwnedCardsDetailed(userId);
  const { data: wishedInDexSet = new Set<number>() } = useWishedDexNums(userId);
  const [zoomIndex, setZoomIndex] = useState<number | null>(null);
  const ownedCardsByDex = useMemo(() => new Map(ownedCardsDetailed.map(c => [c.dexNum, c])), [ownedCardsDetailed]);
  // The official National Dex card's value only — distinct from "Valeur
  // estimée de ta collection" on the Dashboard, which sums the full owned
  // ledger (duplicates, non-official printings) instead.
  const nationalDexValue = useMemo(
    () => ownedCardsDetailed.reduce((sum, c) => sum + (c.cardmarketTrendEur ?? 0), 0),
    [ownedCardsDetailed],
  );
  const dexPrices = useMemo(
    () => new Map(ownedCardsDetailed.map(c => [c.dexNum, c.cardmarketTrendEur])),
    [ownedCardsDetailed],
  );
  const { data: tcgIndex = new Map() } = useTcgIndex();
  const { data: sets = [] } = useTcgSets();
  const { data: rarities = [] } = useTcgRarities();

  // "New card added" + type-milestone celebration on return from pokemon/[num].tsx
  // (see useBackTo's extraParams in lib/navigation.ts). useToggleCard's optimistic
  // update (lib/collection.ts) merges into whatever was already cached for
  // user_dex/owned_card_images — if this screen's queries hadn't been fetched yet
  // this session, that optimistic merge starts from an empty set and the result
  // only contains the just-captured dex_num, silently dropping everything else
  // until the invalidation-triggered refetch lands. Explicitly refetch both here
  // and use their settled results directly, instead of trusting whatever `owned`/
  // `ownedImages` happen to hold on the render right after navigating back.
  const [captureQueue, setCaptureQueue] = useState<CaptureEvent[]>([]);
  const currentCapture = captureQueue[0] ?? null;
  const processedCaptureRef = useRef<string | null>(null);
  useEffect(() => {
    if (!newCard) return;
    if (processedCaptureRef.current === newCard) return;
    const dexNum = parseInt(newCard, 10);
    const pokemon = POKEDEX.find(p => p.num === dexNum);
    if (!pokemon) return;
    processedCaptureRef.current = newCard;
    router.setParams({ newCard: undefined });
    (async () => {
      const [ownedResult, imagesResult] = await Promise.all([refetchOwned(), refetchOwnedImages()]);
      const freshOwned = ownedResult.data ?? new Set<number>();
      const image = imagesResult.data?.get(dexNum);
      if (!image || !freshOwned.has(dexNum)) return; // still not settled — give up rather than show wrong data
      const milestones = checkTypeMilestones(POKEDEX, dexNum, freshOwned);
      setCaptureQueue(q => [
        ...q,
        { id: `dex-${dexNum}`, kind: 'dex', pokemonName: getName(pokemon, locale), imageSmall: image },
        ...milestones.map((m, i): CaptureEvent => ({ id: `type-milestone-${dexNum}-${m.type}-${i}`, kind: 'typeMilestone', type: m.type, count: m.count })),
      ]);
    })();
  }, [newCard, router, refetchOwned, refetchOwnedImages]);

  // Landed here from GlobalSearchBubble (?locate=<dexNum>) — scroll to and
  // highlight that Pokémon the same way a search that narrows to exactly one
  // match already does (see locateNum below), without requiring the user to
  // retype the same search in this screen's own search box. One-shot: cleared
  // from the URL immediately so it doesn't keep re-triggering the scroll (e.g.
  // after the user manually scrolls away) or linger across a later visit.
  const [locateFromParam, setLocateFromParam] = useState<number | null>(null);
  useEffect(() => {
    if (!locate) return;
    const dexNum = parseInt(locate, 10);
    router.setParams({ locate: undefined });
    if (POKEDEX.some(p => p.num === dexNum)) setLocateFromParam(dexNum);
  }, [locate, router]);

  // Slide-in direction for arriving from Collection/Wishlist via PokedexSectionTabs
  // (see withReturnTo/from there) — navToken changes on every navigation event
  // (even repeat visits from the same section) so SlideTransition's effect
  // reliably replays; a bare `from` string wouldn't change between two
  // consecutive same-origin visits.
  const [sectionDirection, setSectionDirection] = useState<'left' | 'right' | null>(null);
  const [navToken, setNavToken] = useState(0);
  const sectionSwipeGesture = useSectionSwipeGesture('pokedex');
  useEffect(() => {
    if (!from) return;
    const fromSection = hrefToSection(safeDecodeURIComponent(from));
    const fromIdx = fromSection ? sectionIndex(fromSection) : null;
    const ownIdx = sectionIndex('pokedex');
    const dir: 'left' | 'right' | null = fromIdx === null || fromIdx === ownIdx ? null : fromIdx < ownIdx ? 'right' : 'left';
    setSectionDirection(dir);
    setNavToken(n => n + 1);
    router.setParams({ from: undefined });
  }, [from, router]);

  // Lazily seeded from the last known view (lib/pokedex-view-state.ts) rather
  // than hardcoded defaults — useBackTo's router.replace (lib/navigation.ts)
  // recreates this screen on the way back from a Pokémon's detail page
  // instead of popping back to the existing instance, which would otherwise
  // silently drop every filter/search/sort/scroll choice made before diving in.
  const savedView = useRef(getPokedexViewState()).current;
  const [search, setSearch]         = useState(savedView.search);
  const [statusFilter, setStatus]   = useState<StatusFilter>(savedView.statusFilter);
  const [typeFilter, setType]       = useState<PokemonType[]>(savedView.typeFilter);
  const [setFilter, setSet]         = useState<string | null>(savedView.setFilter);
  const [rarityFilter, setRarity]   = useState<string | null>(savedView.rarityFilter);
  const [generationFilter, setGeneration] = useState<number[]>(savedView.generationFilter);
  const [sort, setSort]             = useState<SortKey>(savedView.sort);
  const [columns, setColumns]       = useState<2 | 3 | 4 | null>(savedView.columns);
  useEffect(() => {
    setPokedexViewState({ search, statusFilter, typeFilter, setFilter, rarityFilter, generationFilter, sort, columns });
  }, [search, statusFilter, typeFilter, setFilter, rarityFilter, generationFilter, sort, columns]);
  const { viewMode, toggleViewMode, pageLayout, cyclePageLayout } = usePokedexViewMode();

  // Page/binder mode is meant as a chrome-free "contemplation" view — hero,
  // section tabs, the page toolbar/nav arrows, and the global tab bar + FABs
  // (app/(app)/_layout.tsx, sharing the same translateY) all hide the moment
  // it's entered, brought back with a tap anywhere on the page.
  const [pageChromeVisible, setPageChromeVisible] = useState(false);
  const { hide: hideTabBar, show: showTabBar } = useTabBarVisibility();
  // The inner (tabs) navigator (dashboard/pokedex/friends) keeps every tab
  // mounted when switching between them (no unmountOnBlur) — this screen
  // never actually unmounts just because the user tapped "Social", so a
  // plain useEffect(() => () => showTabBar(), []) cleanup here would never
  // fire, leaving the global bar/FABs stuck hidden on every other screen
  // (confirmed live 2026-09-24). useFocusEffect's cleanup fires on losing
  // focus specifically, mount/unmount or not — always restore on the way
  // out; re-sync (and reset to hidden, restarting the "contemplation" feel)
  // on the way back in if still in page mode.
  useFocusEffect(
    useCallback(() => {
      if (viewMode === 'page') {
        setPageChromeVisible(false);
        hideTabBar();
      } else {
        setPageChromeVisible(true);
        showTabBar();
      }
      return () => showTabBar();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [viewMode]),
  );

  // Debounced: search can shrink the grid (FlashList, numColumns > 1) drastically
  // on every keystroke — see lib/use-debounced-value.ts for why that's unsafe.
  const debouncedSearch = useDebouncedValue(search, 200);
  // Once the user types their own search here, a leftover ?locate= jump from
  // GlobalSearchBubble is forgotten for good — otherwise clearing that typed
  // search back to empty would fall through to locateNum below and silently
  // re-scroll to the earlier, unrelated ?locate= target.
  useEffect(() => { if (search.trim() && locateFromParam != null) setLocateFromParam(null); }, [search, locateFromParam]);
  const items = useMemo(
    () => applyPokedexPipeline(POKEDEX, owned, tcgIndex, {
      search: debouncedSearch, statusFilter, typeFilter, setFilter, rarityFilter, generationFilter, sort,
    }, collectedDex, locale),
    [owned, tcgIndex, debouncedSearch, statusFilter, typeFilter, setFilter, rarityFilter, generationFilter, sort, collectedDex, locale],
  );

  // Same pipeline, search left out — honors every other active filter but
  // never narrows the grid down by name/number. Lets a search that uniquely
  // identifies one Pokémon "locate" it (scroll to + highlight, see
  // PokedexGrid's locateNum) instead of hiding every other tile, which is
  // the whole point at a convention: glance at where it sits amid the rest
  // of the dex and what's around it, not just see it in isolation.
  const itemsNoSearch = useMemo(
    () => applyPokedexPipeline(POKEDEX, owned, tcgIndex, {
      search: '', statusFilter, typeFilter, setFilter, rarityFilter, generationFilter, sort,
    }, collectedDex, locale),
    [owned, tcgIndex, statusFilter, typeFilter, setFilter, rarityFilter, generationFilter, sort, collectedDex, locale],
  );
  // Only when the search text narrows to exactly one Pokémon (among the
  // other active filters) — 0 or 2+ matches fall back to the normal
  // filtered `items` list below, same as before this feature existed.
  // Typing a search here takes priority over a pending ?locate= jump (see
  // the effect above) — the user is actively looking for something else now.
  const locateNum = useMemo(() => {
    if (debouncedSearch.trim()) {
      const matches = itemsNoSearch.filter(p => pokemonLocateMatch(p, debouncedSearch));
      return matches.length === 1 ? matches[0].num : null;
    }
    return locateFromParam;
  }, [itemsNoSearch, debouncedSearch, locateFromParam]);
  const displayItems = locateNum != null ? itemsNoSearch : items;

  const filterHintParts: string[] = [];
  if (generationFilter.length) filterHintParts.push(generationFilter.map(g => `Gen ${g}`).join(' + '));
  if (typeFilter.length) filterHintParts.push(typeFilter.map(ty => getTypeLabel(ty, locale)).join(locale === 'en' ? ' or ' : ' ou '));
  if (setFilter) {
    const s = sets.find(s => s.id === setFilter);
    filterHintParts.push(s ? setFlagLabel(s.name, s.region, s.id) : setFilter);
  }
  if (rarityFilter) filterHintParts.push(rarityFilter);
  const filterHint = filterHintParts.length ? filterHintParts.join(' + ') : undefined;

  const ownedItems = useMemo(() => displayItems.filter(p => p.owned), [displayItems]);
  const ownedCount = ownedItems.length;
  const pct = displayItems.length > 0 ? Math.round((ownedCount / displayItems.length) * 100) : 0;

  const zoomPokemon = zoomIndex !== null ? ownedItems[zoomIndex] : null;
  const zoomCard = zoomPokemon ? ownedCardsByDex.get(zoomPokemon.num) : null;
  const zoomCardImage = zoomCard ? { image_small: zoomCard.imageSmall, image_large: zoomCard.imageLarge } : null;

  const reset = () => { setStatus('all'); setType([]); setSet(null); setRarity(null); setGeneration([]); };

  // Exports whatever the current filters show (`items`, not `displayItems` —
  // locate mode intentionally shows the full unfiltered grid on-screen, but
  // exporting is still meant to export the filter the user actually set, see
  // lib/pokedex-export.ts). Platform fork because expo-print's web shim
  // prints the current page's own HTML rather than accepting a custom
  // string (unlike native) — so web opens a fresh window with the generated
  // document and prints that instead of going through expo-print at all.
  const [exporting, setExporting] = useState(false);
  const handleExport = async () => {
    setExporting(true);
    try {
      const html = buildExtractHtml(items, ownedImages, ownedCardsByDex, locale, filterHint);
      if (Platform.OS === 'web') {
        const win = window.open('', '_blank');
        if (!win) throw new Error('popup blocked');
        win.document.write(html);
        win.document.close();
        win.focus();
        win.print();
      } else {
        const { uri } = await Print.printToFileAsync({ html });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
        }
      }
    } catch {
      toast(t('pokedex.exportError'));
    } finally {
      setExporting(false);
    }
  };

  if (dexLoading) {
    return (
      <SafeAreaView style={styles.screen}>
        <PokedexSectionTabs active="pokedex" />
        <View style={styles.center}><ActivityIndicator /></View>
      </SafeAreaView>
    );
  }

  const showChrome = viewMode !== 'page' || pageChromeVisible;

  return (
    <SafeAreaView style={styles.screen}>
      {showChrome && (
        <>
          <LinearGradient
            colors={heroGradient}
            start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={styles.hero}>
            <ProgressRing pct={pct} size={56} strokeWidth={7} color={heroSurfaceActive} trackColor={heroTrack} centerLabel={`${pct}%`} />
            <View style={styles.heroText}>
              <Text style={styles.heroTitle}>{t('pokedex.heroTitle')}</Text>
              <Text style={styles.heroCount}>{ownedCount} / {displayItems.length}</Text>
              <Text style={styles.heroValue}>≈ {eurFormatter(locale).format(nationalDexValue)}</Text>
              {filterHint && <Text style={styles.heroFilter}>{t('pokedex.filterHint', { hint: filterHint })}</Text>}
            </View>
            <RefreshButton refreshing={refreshing} onRefresh={onRefresh} color={heroTextColor} />
          </LinearGradient>
          <PokedexSectionTabs active="pokedex" />
        </>
      )}
      {/* flex:1 wrapper establishes its own positioning context for
          SearchFilterBar's absolute overlay/toolbar, so it anchors below the
          hero + section tabs instead of covering them (its parent would
          otherwise be the full-screen SafeAreaView). */}
      <View style={{ flex: 1 }}>
        {viewMode === 'page' ? (
          // PokedexPager pages between individual Pokémon via its own
          // horizontal, native `pagingEnabled` ScrollView — layering the
          // section-swipe gesture on top here would fight it over every
          // horizontal drag, so this mode skips it. Grid mode has no
          // horizontal scrolling of its own, so it's the only one that gets it.
          <SlideTransition transitionKey={navToken} direction={sectionDirection} style={{ flex: 1 }}>
            <PokedexPager
              items={items}
              pageLayout={pageLayout}
              ownedImages={ownedImages}
              wishedInDexSet={wishedInDexSet}
              cardPrices={dexPrices}
              chromeVisible={pageChromeVisible}
              onBackgroundPress={() => setPageChromeVisible(v => {
                const next = !v;
                if (next) showTabBar(); else hideTabBar();
                return next;
              })}
              onExit={toggleViewMode}
              onSelect={num => router.push(withReturnTo(wishedInDexSet.has(num) ? `/pokemon/${num}?wishes=1` : `/pokemon/${num}`, '/pokedex') as never)}
              onLongSelect={num => {
                const idx = ownedItems.findIndex(p => p.num === num);
                if (idx !== -1) setZoomIndex(idx);
              }}
            />
          </SlideTransition>
        ) : (
          <GestureDetector gesture={sectionSwipeGesture} touchAction="pan-y">
            {/* userSelect:none (RNW-only — see pokemon/[num].tsx's screen style
                for the same fix) stops a swipe from becoming a native text-drag-
                select, which would otherwise eat the gesture first. */}
            <SlideTransition transitionKey={navToken} direction={sectionDirection} style={{ flex: 1, userSelect: 'none' } as any}>
              <PokedexGrid
                items={displayItems}
                ownedImages={ownedImages}
                wishedInDexSet={wishedInDexSet}
                columnsOverride={columns}
                cardPrices={dexPrices}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />}
                initialScrollOffset={savedView.scrollOffset}
                onScrollOffsetChange={y => setPokedexViewState({ scrollOffset: y })}
                locateNum={locateNum}
                onSelect={num => router.push(withReturnTo(wishedInDexSet.has(num) ? `/pokemon/${num}?wishes=1` : `/pokemon/${num}`, '/pokedex') as never)}
                onLongSelect={num => {
                  const idx = ownedItems.findIndex(p => p.num === num);
                  if (idx !== -1) setZoomIndex(idx);
                }}
              />
            </SlideTransition>
          </GestureDetector>
        )}
        <CardZoomModal
          card={zoomCardImage}
          caption={zoomPokemon ? `#${String(zoomPokemon.num).padStart(4, '0')} · ${getName(zoomPokemon, locale)}` : undefined}
          setLabel={zoomCard?.setId ? setFlagLabel(zoomCard.setName ?? '', zoomCard.region, zoomCard.setId) : undefined}
          onOpenSet={zoomCard?.setId ? () => {
            const setId = zoomCard.setId!;
            setZoomIndex(null);
            router.push(withReturnTo(`/pinned-set/${setId}`, '/pokedex') as never);
          } : undefined}
          onClose={() => setZoomIndex(null)}
          onSwipeNext={() => setZoomIndex(i => i === null || ownedItems.length === 0 ? null : (i + 1) % ownedItems.length)}
          onSwipePrev={() => setZoomIndex(i => i === null || ownedItems.length === 0 ? null : (i - 1 + ownedItems.length) % ownedItems.length)}
        />
        <SearchFilterBar
          search={search} onSearch={setSearch}
          statusFilter={statusFilter} onStatus={setStatus}
          typeFilter={typeFilter} onType={setType}
          setFilter={setFilter} onSet={setSet}
          rarityFilter={rarityFilter} onRarity={setRarity}
          generationFilter={generationFilter} onGeneration={setGeneration}
          sort={sort} onSort={setSort}
          sets={sets} rarities={rarities}
          onReset={reset}
          columns={columns} onColumns={setColumns}
          viewMode={viewMode} onToggleViewMode={toggleViewMode}
          pageLayout={pageLayout} onCyclePageLayout={cyclePageLayout}
          pageChromeVisible={pageChromeVisible}
          onExport={handleExport} exporting={exporting}
          collapsible
        />
      </View>
      <CaptureEffect event={currentCapture} onDone={() => setCaptureQueue(q => q.slice(1))} />
    </SafeAreaView>
  );
}
