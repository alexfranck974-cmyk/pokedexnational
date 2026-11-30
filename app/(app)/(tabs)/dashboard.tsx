import { useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, Pressable, Animated, Easing, RefreshControl, ActivityIndicator, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import pokedexData from '@/data/pokedex.json';
import type { Pokemon } from '@/lib/types';
import { useSession, useOwnProfile } from '@/lib/auth';
import { useUserDex, useAllOwnedCardsDetailed, useAllOwnedCardsLedgerDetailed, useAllWishedCards, useOwnedCardQuantities } from '@/lib/collection';
import { useShowcase } from '@/lib/favorites';
import { useFriendNewsFeed } from '@/lib/friend-news';
import { useSetGoals, useToggleSetGoal } from '@/lib/collection-goals';
import { useDashboardRingLayout, type RingKey } from '@/lib/dashboard-layout';
import { useTcgSets } from '@/lib/tcg-index';
import { enterPokemonDetail, withReturnTo } from '@/lib/navigation';
import { totalCollectionValue, computeSetGoalsProgress, averageProgress } from '@/lib/dashboard-stats';
import { classifyRarity } from '@/lib/rarity-tiers';
import { cardDisplayName } from '@/lib/tcg-name';
import { useRecentAdditionsFilter } from '@/lib/recent-additions-filter';
import { isPriceAlertTriggered, type WishlistCard } from '@/lib/wishlist-list';
import { withAlpha } from '@/lib/color-utils';
import { setFlagLabel } from '@/lib/tcg-set-labels';
import { eurFormatter } from '@/lib/trades';
import { useLocale, useT } from '@/lib/locale';
import { PokedexHeroCard } from '@/components/PokedexHeroCard';
import { RecentAdditionsStrip } from '@/components/RecentAdditionsStrip';
import { NewSetBanner } from '@/components/NewSetBanner';
import { BadgesSection } from '@/components/BadgesSection';
import { VitrineCarousel } from '@/components/VitrineCarousel';
import { CardZoomModal } from '@/components/CardZoomModal';
import { RingMenuItem } from '@/components/RingMenuItem';
import { DashboardLayoutSheet } from '@/components/DashboardLayoutSheet';
import { SetGoalTile } from '@/components/SetGoalTile';
import { SetGoalPicker } from '@/components/SetGoalPicker';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { TradeHistoryModal } from '@/components/TradeHistoryModal';
import { RefreshButton } from '@/components/RefreshButton';
import { useCompletedTradesCount } from '@/lib/trades';
import { useTheme, useThemedStyles, radius, spacing, fonts, TAB_BAR_CLEARANCE } from '@/lib/theme';
import { useMotion } from '@/lib/motion';
import { useDashboardHeroStyle } from '@/lib/dashboard-hero-style';
import { usePullToRefresh } from '@/lib/use-pull-to-refresh';
import { useHideOnScrollProps } from '@/lib/tab-bar-visibility';

// SetGoalTile's rendered height (ring + 2 text lines + tile padding) — fixed rather
// than measured via onLayout so the accordion animation doesn't depend on a layout
// pass completing first.
const COLLECTION_ROW_HEIGHT = 130;

const POKEDEX = pokedexData as Pokemon[];
const OBJECTIVES_TINT = '#38bdf8';
const TRADE_TINT = '#2dd4bf';
const CARDS_TINT = '#a78bfa';
const ALERTS_TINT = '#34d399';

// Zigzag vertical offsets by *position* in the visible, ordered ring list —
// not tied to which ring is there, so the "nebula" cluster look survives
// reordering/hiding instead of only looking right in the original order.
const NEBULA_ITEM_OFFSETS = [0, 26, 10, 22, 14];
const DEFAULT_RING_LAYOUT = { order: ['goals', 'badges', 'trades', 'cards', 'priceAlerts'] as RingKey[], hidden: new Set<RingKey>() };

export default function DashboardScreen() {
  const router = useRouter();
  const { locale } = useLocale();
  const t = useT();
  const { session } = useSession();
  const userId = session?.user.id;
  const joinedAt = session?.user.created_at;
  const { data: ownProfile } = useOwnProfile(userId);
  // Same query key as the Social tab's own badge dot (app/(app)/_layout.tsx) —
  // React Query dedupes, so this doesn't add a second network request, just a
  // second read of the already-warm cache. Deliberately just a signal next to
  // the greeting (tap → /news directly), not a second preview card here —
  // friends.tsx already owns that on the Social tab.
  const { data: friendNews = [] } = useFriendNewsFeed(userId);
  // "Bonjour"/"Bonsoir" rather than "Bonjour"/"Bon après-midi"/"Bonsoir" — the
  // simple two-way split matches how the greeting is actually said out loud
  // in French, no false-precision third bucket needed for a decorative header.
  const greeting = useMemo(() => {
    const isEvening = new Date().getHours() >= 18;
    return ownProfile?.display_name
      ? t(isEvening ? 'dashboard.greetingEveningName' : 'dashboard.greetingMorningName', { name: ownProfile.display_name })
      : t(isEvening ? 'dashboard.greetingEvening' : 'dashboard.greetingMorning');
  }, [ownProfile?.display_name, t]);
  const { data: owned = new Set<number>(), isLoading: dexLoading } = useUserDex(userId);
  const { data: ownedCards = [] } = useAllOwnedCardsDetailed(userId);
  const { data: showcase = new Set<number>() } = useShowcase(userId);
  const { data: wishedCards = [] } = useAllWishedCards(userId);
  const { data: ledgerCards = [] } = useAllOwnedCardsLedgerDetailed(userId);
  const { data: ownedQuantities = new Map<string, number>() } = useOwnedCardQuantities(userId);
  // Distinct from the National Dex ring (one official card per Pokémon) —
  // this is the raw physical count, duplicates included.
  const totalCardsOwned = useMemo(
    () => Array.from(ownedQuantities.values()).reduce((sum, q) => sum + q, 0),
    [ownedQuantities],
  );
  const [goalPickerOpen, setGoalPickerOpen] = useState(false);
  const [tradeHistoryOpen, setTradeHistoryOpen] = useState(false);
  const [layoutSheetOpen, setLayoutSheetOpen] = useState(false);
  const { data: ringLayout = DEFAULT_RING_LAYOUT } = useDashboardRingLayout(userId);
  const [unpinTarget, setUnpinTarget] = useState<{ setId: string; setName: string } | null>(null);
  const { data: completedTradesCount = 0 } = useCompletedTradesCount(userId);
  const { data: goals = [] } = useSetGoals(userId);
  const { data: allSets = [] } = useTcgSets();
  const toggleGoal = useToggleSetGoal();
  const setsById = useMemo(() => new Map(allSets.map(s => [s.id, s])), [allSets]);
  const pinnedSetIds = useMemo(() => new Set(goals.map(g => g.setId)), [goals]);
  const goalsProgress = useMemo(() => computeSetGoalsProgress(goals, ledgerCards, allSets), [goals, ledgerCards, allSets]);
  const collectionAvgPct = useMemo(() => averageProgress(goalsProgress), [goalsProgress]);
  const { animationsEnabled } = useMotion();
  const { flatDashboardHero } = useDashboardHeroStyle();
  const [collectionExpanded, setCollectionExpanded] = useState(false);
  const collectionAccordionHeight = useRef(new Animated.Value(0)).current;
  const toggleCollectionExpanded = () => {
    const next = !collectionExpanded;
    setCollectionExpanded(next);
    const target = next ? COLLECTION_ROW_HEIGHT : 0;
    if (!animationsEnabled) {
      collectionAccordionHeight.setValue(target);
      return;
    }
    Animated.timing(collectionAccordionHeight, {
      toValue: target,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  };

  const wishedCardIds = useMemo(() => new Set(wishedCards.map((c: { id: string }) => c.id)), [wishedCards]);
  const triggeredAlertsCount = useMemo(() => (wishedCards as WishlistCard[]).filter(isPriceAlertTriggered).length, [wishedCards]);
  const collectionValue = useMemo(() => totalCollectionValue(ledgerCards, ownedQuantities), [ledgerCards, ownedQuantities]);
  const [zoomIndex, setZoomIndex] = useState<number | null>(null);
  const ownedCardsByDex = useMemo(() => new Map(ownedCards.map(c => [c.dexNum, c])), [ownedCards]);
  const vitrineCards = useMemo(() => Array.from(showcase)
    .map(dexNum => ownedCardsByDex.get(dexNum))
    .filter((c): c is NonNullable<typeof c> => !!c)
    .slice(0, 6), [showcase, ownedCardsByDex]);
  const vitrineItems = useMemo(() => vitrineCards.map((c, i) => ({
    key: c.cardId,
    image: c.imageLarge ?? c.imageSmall,
    onPress: () => setZoomIndex(i),
  })), [vitrineCards]);
  const zoomCard = zoomIndex !== null ? vitrineCards[zoomIndex] : null;

  const [recentZoomIndex, setRecentZoomIndex] = useState<number | null>(null);
  const { filter: recentFilter, setFilter: setRecentFilter } = useRecentAdditionsFilter();
  const recentCards = useMemo(() => [...ledgerCards]
    .filter(c => recentFilter === 'all' || classifyRarity(c.rarity) === recentFilter)
    .sort((a, b) => new Date(b.acquiredAt).getTime() - new Date(a.acquiredAt).getTime())
    .slice(0, 10), [ledgerCards, recentFilter]);
  const recentAdditionItems = useMemo(() => recentCards.map((c, i) => ({
    key: `${c.cardId}-${c.finish}`,
    image: c.imageSmall,
    dexNum: c.dexNum,
    acquiredAt: c.acquiredAt,
    onPress: () => setRecentZoomIndex(i),
  })), [recentCards]);
  const recentZoomCard = recentZoomIndex !== null ? recentCards[recentZoomIndex] : null;

  const { colors } = useTheme();
  const { refreshing, onRefresh } = usePullToRefresh();
  const hideOnScrollProps = useHideOnScrollProps();
  const styles = useThemedStyles((colors, shadow) => ({
    screen: { flex: 1, backgroundColor: colors.bg },
    center: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const },
    scroll: { padding: spacing.lg, paddingBottom: spacing.lg + TAB_BAR_CLEARANCE, gap: spacing.lg },
    // Blurred art from the vitrine's lead card behind the title/value block —
    // a bit of "this is a real collection" presence right at the top, instead
    // of the whole opening screen being rings and text. Rounded + contained
    // (not full-bleed to the screen edge) so it doesn't fight the ScrollView's
    // own padding; falls back to a flat colors.surface backdrop when there's
    // no vitrine card yet (new account) rather than showing nothing.
    heroBackdropWrap: {
      borderRadius: radius.xl, overflow: 'hidden' as const, padding: spacing.md, gap: 2,
      backgroundColor: colors.surface,
    },
    heroBackdropImg: { ...StyleSheet.absoluteFill, opacity: 0.55 },
    // Distinct card + shadow around the Vitrine (vs. the plain-strip Recent
    // Additions below) — the curated showcase reads as the page's "hero"
    // content, Recent Additions as a lightweight, automatic log underneath.
    vitrineFrame: {
      borderRadius: radius.xl, backgroundColor: colors.surface, paddingVertical: spacing.xs, ...shadow.md,
    },
    titleRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
    titleActions: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md },
    h1: { fontSize: 30, fontFamily: fonts.display, color: colors.text },
    collectionValue: { fontSize: 15, fontFamily: fonts.monoBold, color: colors.success },

    // Loose zigzag rather than a straight row — a "nebula" cluster feel without
    // true randomness, which would be unreliable to keep readable/tappable
    // across phone and desktop widths.
    // `center` + a fixed `gap` (not `space-around`) so the cluster stays tight
    // on wide desktop viewports instead of the rings drifting apart with the
    // container — nothing in this app caps screen width, so this row has to
    // hold its own shape regardless of how wide the page gets.
    // flexWrap is a safety net, not the primary fix — at 4 rings x 64px this
    // still fits one row down to ~320px width, but wrapping beats letting a
    // ring get clipped off-screen if it ever doesn't (bigger font scale, an
    // extra ring added later, etc). rowGap/columnGap so a wrapped 2nd row
    // doesn't lose the horizontal gap that `gap` would otherwise apply to both axes.
    nebula: {
      flexDirection: 'row' as const, flexWrap: 'wrap' as const, justifyContent: 'center' as const,
      alignItems: 'flex-start' as const, rowGap: spacing.lg, columnGap: spacing.lg,
    },
    // Same visual language as the Social tab's own unread dot
    // (app/(app)/_layout.tsx's requestDot) — one badge look app-wide.
    newsDot: {
      position: 'absolute' as const, top: -1, right: -3, width: 9, height: 9, borderRadius: 5,
      backgroundColor: '#ef4444', borderWidth: 1.5,
    },
    addBadge: {
      position: 'absolute' as const, bottom: -2, right: -2, width: 22, height: 22, borderRadius: 11,
      backgroundColor: colors.primary, alignItems: 'center' as const, justifyContent: 'center' as const,
      borderWidth: 2, borderColor: colors.bg,
      shadowColor: colors.primaryGlint, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 }, elevation: 4,
    },
  }));

  const ringRenderers: Record<RingKey, () => React.ReactNode> = {
    goals: () => (
      <RingMenuItem
        tint={OBJECTIVES_TINT}
        pct={goals.length > 0 ? collectionAvgPct : undefined}
        centerLabel={goals.length > 0 ? `${collectionAvgPct}%` : '+'}
        label={t('dashboard.collectionLabel')}
        onPress={() => goals.length === 0 ? setGoalPickerOpen(true) : toggleCollectionExpanded()}
        badge={
          <Pressable onPress={() => setGoalPickerOpen(true)} hitSlop={6} style={styles.addBadge}>
            <Ionicons name="add" size={13} color="white" />
          </Pressable>
        }
      />
    ),
    badges: () => (
      <BadgesSection userId={userId} wishedCardIds={wishedCardIds} wishlistCount={wishedCards.length} />
    ),
    trades: () => (
      <RingMenuItem
        tint={TRADE_TINT}
        centerLabel={String(completedTradesCount)}
        centerSub={t('dashboard.tradesSub')}
        label={t('dashboard.tradesLabel')}
        onPress={() => setTradeHistoryOpen(true)}
      />
    ),
    cards: () => (
      <RingMenuItem
        tint={CARDS_TINT}
        centerLabel={String(totalCardsOwned)}
        centerSub={t('dashboard.cardsSub')}
        label={t('dashboard.ownedLabel')}
        onPress={() => router.push('/favorites' as never)}
      />
    ),
    priceAlerts: () => (
      <RingMenuItem
        tint={ALERTS_TINT}
        centerLabel={String(triggeredAlertsCount)}
        centerSub={t('dashboard.alertsSub')}
        label={t('dashboard.alertsLabel')}
        onPress={() => router.push('/wishlist?alerts=1' as never)}
      />
    ),
  };
  const visibleRings = ringLayout.order.filter(k => !ringLayout.hidden.has(k));

  if (dexLoading) {
    return (
      <SafeAreaView style={styles.screen}>
        <View style={styles.center}><ActivityIndicator /></View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />}
        {...hideOnScrollProps}>
        <View style={styles.heroBackdropWrap}>
          {!flatDashboardHero && vitrineCards[0] && (
            <>
              <Image
                source={{ uri: vitrineCards[0].imageLarge ?? vitrineCards[0].imageSmall }}
                style={styles.heroBackdropImg}
                contentFit="cover"
                blurRadius={30}
              />
              <LinearGradient
                colors={[withAlpha(colors.surface, 0), colors.surface]}
                start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            </>
          )}
          <View style={styles.titleRow}>
            <Text style={styles.h1}>{greeting}</Text>
            <View style={styles.titleActions}>
              <Pressable
                onPress={() => router.push('/news' as never)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('dashboard.a11yNews')}>
                <Ionicons name="newspaper-outline" size={20} color={colors.textMuted} />
                {friendNews.length > 0 && <View style={[styles.newsDot, { borderColor: colors.surface }]} />}
              </Pressable>
              <Pressable
                onPress={() => setLayoutSheetOpen(true)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('dashboard.a11yCustomize')}>
                <Ionicons name="options-outline" size={20} color={colors.textMuted} />
              </Pressable>
              <RefreshButton refreshing={refreshing} onRefresh={onRefresh} color={colors.primary} />
            </View>
          </View>
          <Text style={styles.collectionValue}>
            {t('dashboard.collectionValueLabel', { value: eurFormatter(locale).format(collectionValue) })}
          </Text>
        </View>

        <NewSetBanner userId={userId} joinedAt={joinedAt} />

        <View style={styles.vitrineFrame}>
          <VitrineCarousel title={t('dashboard.vitrineHighlightTitle')} items={vitrineItems} />
        </View>

        <PokedexHeroCard
          userId={userId}
          onSelectMissing={(dexNum) => enterPokemonDetail(router, `/pokemon/${dexNum}`, '/dashboard')}
        />

        <View style={styles.nebula}>
          {visibleRings.map((key, i) => (
            <View key={key} style={{ marginTop: NEBULA_ITEM_OFFSETS[i] ?? 0 }}>
              {ringRenderers[key]()}
            </View>
          ))}
        </View>

        {ledgerCards.length > 0 && (
          <RecentAdditionsStrip items={recentAdditionItems} filter={recentFilter} onFilterChange={setRecentFilter} />
        )}

        {goals.length > 0 && (
          <Animated.View style={{ height: collectionAccordionHeight, overflow: 'hidden' as const }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
              {goals.map(g => {
                const set = setsById.get(g.setId);
                if (!set) return null;
                const setName = setFlagLabel(set.name, set.region, set.id);
                return (
                  <SetGoalTile
                    key={g.setId}
                    userId={userId}
                    setId={g.setId}
                    setName={setName}
                    total={set.cardCount}
                    symbol={set.symbol}
                    onPress={() => router.push(withReturnTo(`/pinned-set/${g.setId}`, '/dashboard') as never)}
                    onUnpin={() => setUnpinTarget({ setId: g.setId, setName })}
                  />
                );
              })}
            </ScrollView>
          </Animated.View>
        )}
      </ScrollView>
      <CardZoomModal
        card={zoomCard ? { image_small: zoomCard.imageSmall, image_large: zoomCard.imageLarge } : null}
        setLabel={zoomCard?.setId ? setFlagLabel(zoomCard.setName ?? '', zoomCard.region, zoomCard.setId) : undefined}
        onOpenSet={zoomCard?.setId ? () => {
          const setId = zoomCard.setId!;
          setZoomIndex(null);
          router.push(withReturnTo(`/pinned-set/${setId}`, '/dashboard') as never);
        } : undefined}
        onClose={() => setZoomIndex(null)}
        onSwipeNext={() => setZoomIndex(i => i === null ? null : (i + 1) % vitrineCards.length)}
        onSwipePrev={() => setZoomIndex(i => i === null ? null : (i - 1 + vitrineCards.length) % vitrineCards.length)}
      />
      <CardZoomModal
        card={recentZoomCard ? { image_small: recentZoomCard.imageSmall, image_large: recentZoomCard.imageLarge } : null}
        caption={recentZoomCard ? `${cardDisplayName(recentZoomCard, recentZoomCard.dexNum, locale)}\n${t('pokemon.addedOn', { date: new Date(recentZoomCard.acquiredAt).toLocaleDateString(locale === 'en' ? 'en-US' : 'fr-FR') })}` : undefined}
        setLabel={recentZoomCard ? `${setFlagLabel(recentZoomCard.setName, recentZoomCard.region, recentZoomCard.setId)} · ${recentZoomCard.cardNumber}` : undefined}
        onOpenSet={recentZoomCard ? () => {
          const setId = recentZoomCard.setId;
          setRecentZoomIndex(null);
          router.push(withReturnTo(`/pinned-set/${setId}`, '/dashboard') as never);
        } : undefined}
        onClose={() => setRecentZoomIndex(null)}
        onSwipeNext={() => setRecentZoomIndex(i => i === null ? null : (i + 1) % recentCards.length)}
        onSwipePrev={() => setRecentZoomIndex(i => i === null ? null : (i - 1 + recentCards.length) % recentCards.length)}
      />
      <SetGoalPicker visible={goalPickerOpen} pinnedSetIds={pinnedSetIds} tint={OBJECTIVES_TINT} onClose={() => setGoalPickerOpen(false)} />
      <DashboardLayoutSheet visible={layoutSheetOpen} layout={ringLayout} onClose={() => setLayoutSheetOpen(false)} />
      <ConfirmDialog
        target={unpinTarget ? { title: t('dashboard.unpinTitle'), message: t('dashboard.unpinMessage', { name: unpinTarget.setName }) } : null}
        confirmLabel={t('common.unpin')}
        onConfirm={() => {
          if (unpinTarget) toggleGoal.mutate({ setId: unpinTarget.setId, currentlyPinned: true });
          setUnpinTarget(null);
        }}
        onCancel={() => setUnpinTarget(null)}
      />
      <TradeHistoryModal userId={userId} visible={tradeHistoryOpen} onClose={() => setTradeHistoryOpen(false)} />
    </SafeAreaView>
  );
}
