import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, Modal, FlatList, Animated, useWindowDimensions, type NativeSyntheticEvent, type NativeScrollEvent, type ScrollViewInstance } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PokemonTile } from './PokemonTile';
import { BackButton } from './BackButton';
import type { PokemonWithState } from '@/lib/pokedex-list';
import { BINDER_LAYOUT_COLS, type BinderLayout } from '@/lib/binders';
import { GENERATIONS, getGeneration, getGenerationLabel } from '@/lib/generations';
import { useLocale, useT, type Locale } from '@/lib/locale';
import { useBackdropDepth } from '@/lib/modal-backdrop';
import { useTheme, useThemedStyles, radius, spacing, fonts, TAB_BAR_CLEARANCE } from '@/lib/theme';
import { PAGE_TOOLBAR_HEIGHT } from './SearchFilterBar';

// Single generation if the page's first/last item fall in the same one
// (the common case under num-asc/num-desc sort), otherwise a "G1 → G2" span
// for a generation-boundary page. Under a non-num sort (name A→Z, etc.) this
// still reads the first/last item's generation — not always contiguous in
// that case, but still a reasonable landmark rather than nothing.
function pageGenerationLabel(pageItems: PokemonWithState[], locale: Locale): string {
  if (pageItems.length === 0) return '';
  const firstGen = GENERATIONS.find(g => g.gen === getGeneration(pageItems[0].num));
  const lastGen = GENERATIONS.find(g => g.gen === getGeneration(pageItems[pageItems.length - 1].num));
  if (!firstGen) return '';
  if (!lastGen || firstGen.gen === lastGen.gen) return getGenerationLabel(firstGen, locale);
  return `${getGenerationLabel(firstGen, locale)} → ${getGenerationLabel(lastGen, locale)}`;
}

interface Props {
  items: PokemonWithState[];
  pageLayout: 9 | 12 | 16;
  ownedImages?: Map<number, string>;
  wishedInDexSet?: Set<number>;
  cardPrices?: Map<number, number | null>;
  onSelect: (num: number) => void;
  onLongSelect?: (num: number) => void;
  /** Hides the page-turn arrows + page-count badge for a chrome-free
   * "contemplation" reading mode — tapping anywhere on the page (outside a
   * tile) calls onBackgroundPress to bring them back. Omit/true for the
   * normal always-visible controls. */
  chromeVisible?: boolean;
  onBackgroundPress?: () => void;
  /** Exits the binder view back to the regular grid — shown as a floating
   * back button alongside the nav arrows/page badge (same chromeVisible
   * guard), since this chrome-free view has no header of its own to put one
   * in otherwise. */
  onExit?: () => void;
}

// Binder-style paged view over the *whole* filtered/sorted dex, continuous
// (no per-generation split — same order as scroll mode, just chunked).
// Modeled directly on app/(app)/binder/[binderId].tsx's page-turn mechanism
// (plain Animated.ScrollView, pagingEnabled, one continuous scrollX driving
// per-page rotateY/scale/opacity) — that screen mounts every page's grid
// simultaneously, fine for a binder's bounded size. At up to 1025/9 ≈ 114
// pages that's not viable here, so only pageIndex±1 render their real grid;
// everything else is an empty width-only placeholder (keeps pagingEnabled's
// scroll math correct without mounting hundreds of tile grids at once).
export function PokedexPager({ items, pageLayout, ownedImages, wishedInDexSet, cardPrices, onSelect, onLongSelect, chromeVisible = true, onBackgroundPress, onExit }: Props) {
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const { locale } = useLocale();
  const t = useT();
  const cols = BINDER_LAYOUT_COLS[pageLayout as BinderLayout];

  const [pageIndex, setPageIndex] = useState(0);
  const [genPickerOpen, setGenPickerOpen] = useState(false);
  const genPickerHasBackdropBeneath = useBackdropDepth(genPickerOpen);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollX = useRef(new Animated.Value(0)).current;

  const pageCount = Math.max(1, Math.ceil(items.length / pageLayout));
  const pages = useMemo(
    () => Array.from({ length: pageCount }, (_, page) => items.slice(page * pageLayout, page * pageLayout + pageLayout)),
    [items, pageCount, pageLayout],
  );

  // Jump targets for the "Aller à…" sheet — the first page containing a given
  // generation's first appearance in `items`, in whatever order it's currently
  // filtered/sorted. A generation absent from the current filter (or filtered
  // out entirely by type/set/rarity) just doesn't get a row, rather than
  // jumping to a dead end.
  const genJumpTargets = useMemo(() => {
    return GENERATIONS.map(g => {
      const itemIdx = items.findIndex(p => getGeneration(p.num) === g.gen);
      if (itemIdx === -1) return null;
      return { gen: g, page: Math.floor(itemIdx / pageLayout) };
    }).filter((x): x is { gen: typeof GENERATIONS[number]; page: number } => x !== null);
  }, [items, pageLayout]);

  // A filter/search/sort change (new `items`) or a layout cycle (3x3/4x3/4x4,
  // changing how many items fit per page) can both shrink `pageCount` or
  // reshuffle what page N means. Without this, the ScrollView's native scroll
  // offset stays at the old pageIndex*width — past the new (shorter) content
  // width when pageCount shrank, which reads as a swipe "stuck" past the last
  // real page (blank page, can't swipe back to content without first swiping
  // forward into the clamped void and back). Re-sync whenever the makeup of
  // pages changes under the user, not just on mount.
  useEffect(() => {
    setPageIndex(i => {
      const clamped = Math.max(0, Math.min(pageCount - 1, i));
      scrollRef.current?.scrollTo({ x: clamped * width, animated: false });
      return clamped;
    });
  }, [pageCount, pageLayout, width]);

  const goToPage = (i: number) => {
    const clamped = Math.max(0, Math.min(pageCount - 1, i));
    setPageIndex(clamped);
    scrollRef.current?.scrollTo({ x: clamped * width, animated: true });
  };

  // Resolving pageIndex ONLY from onMomentumScrollEnd went stale on web (that
  // event doesn't reliably fire for a mouse-drag/trackpad swipe there — a
  // known RNW gap, "momentum" is a native touch-scroll concept). The first
  // attempt at a fix called this on EVERY scroll tick via the native
  // Animated.event's `listener` — which fixed web, but on a real device a
  // fast swipe through 2-3 pages crosses several page-width boundaries in one
  // continuous gesture, so pageIndex (and the ±1 render window it drives,
  // see the component doc comment above) kept changing mid-flight — each
  // change remounting a fresh 9-16-tile grid with its own images/gradients,
  // several times back to back before the gesture even finished. On a real
  // phone that's exactly the kind of back-to-back remount burst that reads as
  // "it freezes" (confirmed 2026-10-24 — the web mouse-drag repro never would
  // have caught this, a desktop browser has far more headroom). Debouncing
  // instead: only commit pageIndex once scrolling has gone quiet for a beat,
  // so a multi-page fling costs exactly one remount at the end, same as
  // onMomentumScrollEnd firing — but driven by "no scroll event recently"
  // instead of a platform event that may never come.
  const latestOffsetRef = useRef(0);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncPageIndexFromOffset = (offsetX: number) => {
    if (!(width > 0)) return; // guards both 0 and a stray NaN/undefined mid-layout
    const idx = Math.round(offsetX / width);
    const clamped = Math.max(0, Math.min(pageCount - 1, idx));
    setPageIndex(prev => (prev === clamped ? prev : clamped));
  };

  const onScrollTick = (offsetX: number) => {
    latestOffsetRef.current = offsetX;
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => syncPageIndexFromOffset(latestOffsetRef.current), 120);
  };

  const onMomentumScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    // Fires reliably on native — resolve immediately instead of waiting out
    // the debounce, so a real touch swipe still feels instant.
    if (settleTimerRef.current) { clearTimeout(settleTimerRef.current); settleTimerRef.current = null; }
    syncPageIndexFromOffset(e.nativeEvent.contentOffset.x);
  };

  useEffect(() => () => { if (settleTimerRef.current) clearTimeout(settleTimerRef.current); }, []);

  const styles = useThemedStyles((colors, shadow) => ({
    // paddingTop clears SearchFilterBar's page-mode top toolbar (this
    // component only ever renders in page mode, so it's unconditional here).
    page: { justifyContent: 'center' as const, padding: spacing.md, paddingTop: spacing.md + PAGE_TOOLBAR_HEIGHT },
    // Absolutely-positioned sibling of the grid, not a flex-wrapping parent
    // around it — confirmed live 2026-09-24 that wrapping the grid in a
    // Pressable here broke BOTH swipe-to-turn-the-page and the tap itself on
    // web: `styles.page` has no explicit height (sized by the horizontal
    // pagingEnabled ScrollView's own scroll-snap machinery), so a flex:1
    // child collapsed to the grid's own content size instead of the full
    // page, and nesting inside a paging ScrollView's content changed its
    // touch/responder negotiation for swipes too. As an absolute `inset:0`
    // sibling instead, it resolves against the nearest ancestor that DOES
    // have a real size (the ScrollView itself) regardless of `page`'s own
    // auto height, and doesn't sit in the swipe gesture's path at all. Given
    // BEFORE the grid in JSX (not after), so the grid's own tile Pressables
    // — later siblings, painted on top — still win hit-testing wherever a
    // tile actually covers; this one only ever receives a tap that lands on
    // truly empty page space.
    backgroundPress: { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 },
    grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, justifyContent: 'center' as const },
    // Tight on purpose — a real binder page has cards sitting edge-to-edge in
    // their sleeves, not floating with daylight between them. Paired with
    // PokemonTile's dense=true (no padding/shadow/text) here specifically;
    // this is still 6 elsewhere (the slot gap alone isn't what read as
    // "distinct bubbles", the tile's own padding+shadow+text block was).
    slot: { padding: 1 },
    // Bottom row (same height as pageBadge below, flanking it left/right)
    // instead of vertically centered over the grid — centered arrows sat on
    // top of the middle row of Pokémon tiles, right where thumbs naturally
    // rest, so they were blocking the view they were meant to help navigate.
    // This band is NOT clear on the sides though: app/(app)/_layout.tsx's
    // GlobalSearchBubble/more-actions FABs are pinned at the same height on
    // both edges (bottom: fabSlot(0) = 94, ~44px wide) on every screen —
    // confirmed live 2026-09-19, the right arrow rendered directly under the
    // global search bubble at spacing.sm. 76px clears both (matches the
    // inset this component's right arrow already used before it lived in
    // this band, now needed on the left arrow too).
    navBtn: {
      position: 'absolute' as const, bottom: TAB_BAR_CLEARANCE, width: 44, height: 44, borderRadius: 22,
      backgroundColor: colors.surface, alignItems: 'center' as const, justifyContent: 'center' as const, opacity: 0.92, ...shadow.md,
    },
    navBtnLeft: { left: 76 },
    navBtnRight: { right: 76 },
    // Top-left, below the (always space-reserved, opacity-faded) page
    // toolbar — the only way out of this chrome-free view, so it shares the
    // same visible-on-tap guard as the nav arrows/page badge rather than
    // being permanently on-screen over the art.
    exitBtn: {
      position: 'absolute' as const, top: spacing.md + PAGE_TOOLBAR_HEIGHT, left: spacing.md, width: 44, height: 44, borderRadius: 22,
      backgroundColor: colors.surface, alignItems: 'center' as const, justifyContent: 'center' as const, opacity: 0.92, ...shadow.md,
    },
    // Clears the floating tab bar (same TAB_BAR_CLEARANCE the FlashList grid
    // uses as contentContainerStyle padding) — sitting at spacing.md like the
    // binder viewer's badge does would land underneath it on this screen.
    pageBadge: {
      position: 'absolute' as const, bottom: TAB_BAR_CLEARANCE, alignSelf: 'center' as const,
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4,
      backgroundColor: colors.overlay, borderRadius: radius.pill, paddingHorizontal: spacing.sm, paddingVertical: 4,
    },
    pageBadgeText: { fontSize: 12, fontFamily: fonts.mono, color: colors.text },
    // Per-page landmark (generation + owned count) — sits above the grid inside
    // the page's own rotating/scaling transform, so it reads as part of that
    // page rather than fixed screen chrome. pointerEvents:'none' lets a tap
    // here still fall through to backgroundPress underneath (toggle chrome).
    pageHeader: { alignItems: 'center' as const, marginBottom: spacing.sm },
    pageHeaderGen: { fontSize: 13, fontFamily: fonts.bodyBold, color: colors.text },
    pageHeaderOwned: { fontSize: 11, fontFamily: fonts.mono, color: colors.textMuted, marginTop: 1 },
    jumpBackdrop: { flex: 1, backgroundColor: colors.backdrop, justifyContent: 'flex-end' as const, alignItems: 'center' as const },
    jumpSheet: { width: '100%' as const, maxHeight: '70%' as const, backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
    jumpHeader: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, padding: 14, borderBottomWidth: 1, borderColor: colors.border },
    jumpTitle: { fontSize: 16, fontFamily: fonts.display, color: colors.text },
    jumpClose: { fontSize: 20, color: colors.textMuted },
    jumpRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, paddingHorizontal: 16, height: 48 },
    jumpRowPressed: { backgroundColor: colors.surfaceAlt },
    jumpRowLabel: { fontSize: 14, fontFamily: fonts.body, color: colors.text },
    jumpRowPage: { fontSize: 12, fontFamily: fonts.mono, color: colors.textMuted },
  }));

  const pageContentWidth = width - spacing.md * 2;
  const slotWidth = pageContentWidth / cols - 12;

  return (
    <View style={{ flex: 1 }}>
      <Animated.ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { x: scrollX } } }],
          { useNativeDriver: true, listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => onScrollTick(e.nativeEvent.contentOffset.x) },
        )}
        scrollEventThrottle={16}
        onMomentumScrollEnd={onMomentumScrollEnd}>
        {pages.map((pageItems, page) => {
          const windowed = Math.abs(page - pageIndex) <= 1;
          if (!windowed) return <View key={page} style={{ width }} />;

          const inputRange = [(page - 1) * width, page * width, (page + 1) * width];
          const rotateY = scrollX.interpolate({ inputRange, outputRange: ['12deg', '0deg', '-12deg'], extrapolate: 'clamp' });
          const scale = scrollX.interpolate({ inputRange, outputRange: [0.94, 1, 0.94], extrapolate: 'clamp' });
          const opacity = scrollX.interpolate({ inputRange, outputRange: [0.75, 1, 0.75], extrapolate: 'clamp' });
          return (
            <Animated.View
              key={page}
              style={[styles.page, { width, opacity, transform: [{ perspective: 800 }, { rotateY }, { scale }] }]}>
              <Pressable style={styles.backgroundPress} onPress={onBackgroundPress} />
              {chromeVisible && (
                <View style={styles.pageHeader} pointerEvents="none">
                  <Text style={styles.pageHeaderGen}>{pageGenerationLabel(pageItems, locale)}</Text>
                  <Text style={styles.pageHeaderOwned}>
                    {t('pokedexPager.ownedOnPage', { owned: pageItems.filter(p => p.owned).length, total: pageItems.length })}
                  </Text>
                </View>
              )}
              <View style={styles.grid}>
                {pageItems.map(item => (
                  <View key={item.num} style={[styles.slot, { width: slotWidth + 12 }]}>
                    <PokemonTile
                      pokemon={item}
                      owned={item.owned}
                      collected={item.collected}
                      ownedCardImage={ownedImages?.get(item.num)}
                      priceEur={cardPrices?.get(item.num)}
                      wishedInDex={wishedInDexSet?.has(item.num)}
                      dense
                      onPress={() => onSelect(item.num)}
                      onZoom={onLongSelect ? () => onLongSelect(item.num) : undefined}
                    />
                  </View>
                ))}
              </View>
            </Animated.View>
          );
        })}
      </Animated.ScrollView>

      {/* Unlike the rest of the chrome (nav arrows/badge/header), the exit stays
          up even in chrome-free contemplation mode, at full strength — a user
          reported not spotting a faded version of this button at all, so this
          is deliberately NOT subtle: there must always be an obvious way out
          without first having to tap the page to bring everything else back. */}
      {onExit && (
        <BackButton onPress={onExit} style={styles.exitBtn} color={colors.text} size={22} />
      )}
      {chromeVisible && pageCount > 1 && (
        <>
          {pageIndex > 0 && (
            <Pressable onPress={() => goToPage(pageIndex - 1)} style={[styles.navBtn, styles.navBtnLeft]} hitSlop={8}>
              <Ionicons name="chevron-back" size={22} color={colors.text} />
            </Pressable>
          )}
          {pageIndex < pageCount - 1 && (
            <Pressable onPress={() => goToPage(pageIndex + 1)} style={[styles.navBtn, styles.navBtnRight]} hitSlop={8}>
              <Ionicons name="chevron-forward" size={22} color={colors.text} />
            </Pressable>
          )}
        </>
      )}
      {chromeVisible && (
        <Pressable
          onPress={() => setGenPickerOpen(true)}
          style={styles.pageBadge}
          accessibilityRole="button"
          accessibilityLabel={t('pokedexPager.a11yJumpToGeneration')}>
          <Text style={styles.pageBadgeText}>{pageIndex + 1}/{pageCount}</Text>
          <Ionicons name="chevron-up" size={11} color={colors.textMuted} />
        </Pressable>
      )}

      <Modal visible={genPickerOpen} transparent animationType="slide" onRequestClose={() => setGenPickerOpen(false)}>
        <Pressable style={[styles.jumpBackdrop, genPickerHasBackdropBeneath && { backgroundColor: 'transparent' }]} onPress={() => setGenPickerOpen(false)}>
          <Pressable style={styles.jumpSheet} onPress={() => {}}>
            <View style={styles.jumpHeader}>
              <Text style={styles.jumpTitle}>{t('pokedexPager.jumpTitle')}</Text>
              <Pressable onPress={() => setGenPickerOpen(false)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('common.close')}>
                <Text style={styles.jumpClose}>✕</Text>
              </Pressable>
            </View>
            <FlatList
              data={genJumpTargets}
              keyExtractor={x => String(x.gen.gen)}
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => { goToPage(item.page); setGenPickerOpen(false); }}
                  style={({ pressed }) => [styles.jumpRow, pressed && styles.jumpRowPressed]}>
                  <Text style={styles.jumpRowLabel}>{getGenerationLabel(item.gen, locale)}</Text>
                  <Text style={styles.jumpRowPage}>{item.page + 1}/{pageCount}</Text>
                </Pressable>
              )}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
