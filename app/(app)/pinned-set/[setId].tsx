import { useMemo, useState } from 'react';
import { View, Text, ActivityIndicator, Pressable, ScrollView, Animated, Platform } from 'react-native';
import { Image } from 'expo-image';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { buildSetExtractHtml } from '@/lib/collection-export';
import { toast } from '@/lib/toast';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CardGallery } from '@/components/CardGallery';
import { CardZoomModal } from '@/components/CardZoomModal';
import { CardCopySheet, EditCopyFooterButton } from '@/components/CardCopySheet';
import { ProgressRing } from '@/components/ProgressRing';
import { EmptyState } from '@/components/EmptyState';
import { CaptureEffect, type CaptureEvent } from '@/components/CaptureEffect';
import type { TcgCardRow } from '@/lib/tcg';
import { useCardsForSet } from '@/lib/tcg';
import { useTcgSets } from '@/lib/tcg-index';
import { useSession } from '@/lib/auth';
import { useAllOwnedCardIds, useToggleOwnedCard, useBulkMarkOwned, useOwnedCardQuantities, useAdjustOwnedCardQuantity, useAllWishedCards, useToggleWish, useOwnedCardFinishes } from '@/lib/collection';
import { useHudDensity, HUD_DENSITY_ICON } from '@/lib/hud-density';
import { useFriends } from '@/lib/friends';
import { useFriendsWantedCards } from '@/lib/trades';
import { TradeMatchPopup, type TradeMatch } from '@/components/TradeMatchPopup';
import { TradeProposalModal, type TradeTarget, type PickedCard } from '@/components/TradeProposalModal';
import { useBackTo } from '@/lib/navigation';
import { setFlagLabel } from '@/lib/tcg-set-labels';
import { currentSetTier } from '@/lib/set-tiers';
import { classifyRarity } from '@/lib/rarity-tiers';
import { buildSetTypeGroups, typesCompletedByToggle } from '@/lib/set-type-completion';
import { useTabBarVisibility } from '@/lib/tab-bar-visibility';
import { usePinnedSetHint } from '@/lib/pinned-set-hint';
import { useTheme, useThemedStyles, radius, spacing, fonts, TAB_BAR_CLEARANCE } from '@/lib/theme';

const TOOLBAR_HEIGHT = 56;

const COLUMN_CYCLE: (3 | 4 | null)[] = [null, 3, 4];

export default function PinnedSetDetail() {
  const { setId } = useLocalSearchParams<{ setId: string }>();
  const router = useRouter();
  const goBack = useBackTo('/dashboard');

  const qc = useQueryClient();
  const { session } = useSession();
  const userId = session?.user.id;

  const { data: cards = [], isLoading: cardsLoading } = useCardsForSet(setId);
  const { data: ownedAll = new Set<string>() } = useAllOwnedCardIds(userId);
  const { data: quantities = new Map<string, number>() } = useOwnedCardQuantities(userId);
  const { data: finishesByCard } = useOwnedCardFinishes(userId);
  const { data: allSets = [] } = useTcgSets();
  const toggleOwned = useToggleOwnedCard();
  const bulkMarkOwned = useBulkMarkOwned();
  const adjustQuantity = useAdjustOwnedCardQuantity();
  const { data: wishedCards = [] } = useAllWishedCards(userId);
  const wishedSet = useMemo(() => new Set(wishedCards.map(c => c.id)), [wishedCards]);
  const toggleWish = useToggleWish();

  const { data: friends = [] } = useFriends(userId);
  const friendIdsArr = useMemo(() => friends.map(f => f.id), [friends]);
  const { data: wantedByFriends = [] } = useFriendsWantedCards(friendIdsArr);
  const [tradeMatch, setTradeMatch] = useState<TradeMatch | null>(null);
  const [tradeTarget, setTradeTarget] = useState<TradeTarget | null>(null);
  const [tradePreset, setTradePreset] = useState<PickedCard | undefined>(undefined);

  const { density, cycleDensity } = useHudDensity();
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [columns, setColumns] = useState<3 | 4 | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  // See onToggle below — cards currently mid-save, ignores a second tap on
  // the same one until the first mutation settles.
  const [pendingToggleIds, setPendingToggleIds] = useState<Set<string>>(new Set());
  const { translateY: toolbarTranslateY } = useTabBarVisibility();
  const { dismissed: hintDismissed, dismiss: dismissHint } = usePinnedSetHint();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [zoomCard, setZoomCard] = useState<TcgCardRow | null>(null);
  const [detailsCard, setDetailsCard] = useState<TcgCardRow | null>(null);
  const [captureQueue, setCaptureQueue] = useState<CaptureEvent[]>([]);
  const currentCapture = captureQueue[0] ?? null;
  const typeGroups = useMemo(() => buildSetTypeGroups(cards), [cards]);

  const exitSelectionMode = () => { setSelectionMode(false); setSelectedIds(new Set()); };

  // Same platform fork as pokedex.tsx's export (see lib/collection-export.ts) —
  // web prints a freshly opened window since expo-print's web shim only ever
  // prints the current page's own HTML, not a custom string like native does.
  const [exporting, setExporting] = useState(false);
  const handleExport = async () => {
    setExporting(true);
    try {
      const html = buildSetExtractHtml(sortedCards, ownedAll, setName);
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
      toast('Impossible de générer le PDF, réessaie.');
    } finally {
      setExporting(false);
    }
  };

  const confirmBulkAdd = () => {
    // Guards against an eager double-tap firing the same batch twice before the
    // button below re-renders as disabled — the second insert would otherwise
    // race the first and collide on the primary key (fixed defensively in
    // useBulkMarkOwned too, but there's no reason to send the duplicate request).
    if (bulkMarkOwned.isPending) return;
    const toAdd = sortedCards.filter(c => selectedIds.has(c.id));
    if (toAdd.length === 0) { exitSelectionMode(); return; }
    // Same completion-celebration logic as the single-card onToggle below, just folded
    // over the whole batch with a running copy of ownedAll so a type that only
    // completes because of *this* selection (not any one single card in it) still fires.
    const runningOwned = new Set(ownedAll);
    const events: CaptureEvent[] = [];
    for (const c of toAdd) {
      const completedTypes = typesCompletedByToggle(c, cards, runningOwned, typeGroups);
      events.push(...completedTypes.map(t => ({ id: `type-${t}-${c.id}`, kind: 'type' as const, type: t })));
      if (completedTypes.length === 0) {
        const tier = classifyRarity(c.rarity);
        if (tier !== 'basic') events.push({ id: `rarity-${c.id}`, kind: 'rarity' as const, tier, rarityLabel: c.rarity ?? '', imageSmall: c.image_small });
      }
      runningOwned.add(c.id);
    }
    if (events.length > 0) setCaptureQueue(q => [...q, ...events]);
    bulkMarkOwned.mutate(
      { cards: toAdd.map(c => ({ cardId: c.id, rarity: c.rarity })) },
      { onSuccess: () => { qc.invalidateQueries({ queryKey: ['set_goal_progress', userId, setId] }); exitSelectionMode(); } },
    );
  };

  const set = useMemo(() => allSets.find(s => s.id === setId), [allSets, setId]);
  const setName = set ? setFlagLabel(set.name, set.region, set.id) : (setId ?? '');
  const total = set?.cardCount ?? cards.length;
  const ownedCount = useMemo(() => cards.filter(c => ownedAll.has(c.id)).length, [cards, ownedAll]);
  // Card numbers are free-form strings (can include suffixes like "TG01"), so a plain
  // string sort would put "10" before "2" — numeric-aware localeCompare avoids that.
  const sortedCards = useMemo(
    () => [...cards].sort((a, b) => a.card_number.localeCompare(b.card_number, undefined, { numeric: true })),
    [cards],
  );
  const pct = total > 0 ? Math.round((ownedCount / total) * 100) : 0;
  const tier = currentSetTier(pct);
  const year = set?.releaseDate ? new Date(set.releaseDate).getFullYear() : null;

  const { colors, heroGradient, heroText, heroTextMuted, heroSurfaceActive, heroTrack } = useTheme();
  const styles = useThemedStyles((colors, shadow) => ({
    screen: { flex: 1, backgroundColor: colors.bg },
    hero: { padding: spacing.md, gap: spacing.sm, ...shadow.sm },
    heroTopRow: { flexDirection: 'row' as const, alignItems: 'center' as const },
    back: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 2, padding: 4 },
    backText: { color: heroText, fontSize: 14, fontFamily: fonts.body },
    heroMain: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md },
    heroLogo: { height: 64, width: '100%' as const, alignSelf: 'center' as const },
    heroName: { fontSize: 20, fontFamily: fonts.display, color: heroText },
    heroCaptionRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, marginTop: 2 },
    heroCaption: { fontSize: 12, fontFamily: fonts.mono, color: heroTextMuted },
    banner: {
      flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 8,
      margin: spacing.sm, marginBottom: 0, padding: spacing.sm,
      backgroundColor: colors.primarySoft, borderRadius: radius.md,
    },
    bannerText: { flex: 1, fontSize: 11, fontFamily: fonts.body, color: colors.text, lineHeight: 15 },
    bannerClose: { padding: 2 },
    // Purely informational hero now (Retour + logo + progress ring + caption)
    // — the view/selection/columns/density controls that used to crowd the
    // hero's top row live here instead, in their own bottom toolbar that
    // hides on scroll same as the floating tab bar (shared translateY from
    // useTabBarVisibility — CardGallery already drives it via its own
    // onScroll, nothing extra to wire for that part).
    toolbarWrap: { position: 'absolute' as const, left: 0, right: 0, bottom: TAB_BAR_CLEARANCE },
    toolbar: {
      flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: spacing.sm,
      height: TOOLBAR_HEIGHT, backgroundColor: colors.surface, borderTopWidth: 1, borderColor: colors.border,
    },
    toolbarBtn: {
      width: 34, height: 34, borderRadius: radius.md, alignItems: 'center' as const, justifyContent: 'center' as const,
      backgroundColor: colors.surfaceAlt,
    },
    toolbarBtnActive: { backgroundColor: colors.primary },
    columnsLabel: { fontSize: 13, fontFamily: fonts.monoBold, color: colors.text },
    bulkBar: {
      position: 'absolute' as const, left: spacing.md, right: spacing.md, bottom: TAB_BAR_CLEARANCE + TOOLBAR_HEIGHT + spacing.sm,
      flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const,
      backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.sm, gap: spacing.sm,
      ...shadow.md,
    },
    bulkBarText: { fontSize: 13, fontFamily: fonts.bodyBold, color: colors.text },
    bulkBarActions: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
    bulkBarCancel: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
    bulkBarCancelText: { fontSize: 13, fontFamily: fonts.body, color: colors.textMuted },
    bulkBarConfirm: { backgroundColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
    bulkBarConfirmDisabled: { opacity: 0.6 },
    bulkBarConfirmText: { fontSize: 13, fontFamily: fonts.bodyBold, color: 'white' },
  }));

  return (
    <SafeAreaView style={styles.screen}>
      <LinearGradient
        colors={heroGradient}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={styles.hero}>
        <View style={styles.heroTopRow}>
          <Pressable onPress={goBack} style={styles.back} hitSlop={8}>
            <Ionicons name="chevron-back" size={18} color={heroText} />
            <Text style={styles.backText}>Retour</Text>
          </Pressable>
        </View>
        {set?.logo && (
          <Image source={{ uri: set.logo }} style={styles.heroLogo} contentFit="contain" accessibilityLabel={setName} />
        )}
        <View style={styles.heroMain}>
          <ProgressRing
            pct={pct} size={64} color={tier?.color ?? heroSurfaceActive}
            trackColor={heroTrack} centerLabel={`${pct}%`}
          />
          <View style={{ flex: 1 }}>
            {!set?.logo && <Text style={styles.heroName} numberOfLines={2}>{setName}</Text>}
            <View style={styles.heroCaptionRow}>
              {tier && <Ionicons name="trophy" size={14} color={tier.color} />}
              <Text style={styles.heroCaption}>
                {year ? `${year} · ` : ''}{ownedCount}/{total} cartes
              </Text>
            </View>
          </View>
        </View>
      </LinearGradient>

      {!hintDismissed && (
        <View style={styles.banner}>
          <Ionicons name="information-circle" size={16} color={colors.primary} />
          <Text style={styles.bannerText}>
            Cocher une carte ici l'ajoute à ta collection de cartes possédées, sans changer ta carte
            choisie du Pokédex national — rends-toi sur sa fiche pour l'utiliser comme carte choisie
            si tu le souhaites.
          </Text>
          <Pressable onPress={dismissHint} hitSlop={8} style={styles.bannerClose} accessibilityRole="button" accessibilityLabel="Fermer">
            <Ionicons name="close" size={16} color={colors.textMuted} />
          </Pressable>
        </View>
      )}

      {cardsLoading ? (
        <ActivityIndicator style={{ marginTop: 24 }} />
      ) : cards.length === 0 ? (
        <EmptyState icon="albums-outline" hint="Aucune carte connue pour cette extension." />
      ) : (
        <CardGallery
          cards={sortedCards}
          ownedSet={ownedAll}
          wishedSet={wishedSet}
          readOnly={false}
          viewMode={viewMode}
          columnsOverride={columns}
          extraBottomInset={TOOLBAR_HEIGHT}
          quantities={quantities}
          onIncrement={c => {
            const currentQuantity = quantities.get(c.id) ?? 0;
            adjustQuantity.mutate(
              { cardId: c.id, delta: 1, currentQuantity, rarity: c.rarity },
              {
                onSuccess: () => {
                  qc.invalidateQueries({ queryKey: ['set_goal_progress', userId, setId] });
                  // "Les doublons sont flaggés comme disponibles automatiquement" — the
                  // instant a card crosses into duplicate territory, check if a friend
                  // already wants it and surface it right away instead of waiting for
                  // them to browse the Marché tab.
                  if (currentQuantity + 1 === 2) {
                    const match = wantedByFriends.find(w => w.card.id === c.id);
                    if (match) setTradeMatch({ friendId: match.friendId, friendName: match.friendName, card: { cardId: c.id, name: c.name, imageSmall: c.image_small } });
                  }
                },
              },
            );
          }}
          onDecrement={c => adjustQuantity.mutate(
            { cardId: c.id, delta: -1, currentQuantity: quantities.get(c.id) ?? 0 },
            { onSuccess: () => qc.invalidateQueries({ queryKey: ['set_goal_progress', userId, setId] }) },
          )}
          onToggle={c => {
            // A rapid double-tap on the same tile fires this twice before the
            // first mutation's optimistic update even lands — the second tap
            // reads the still-stale `wasOwned` and queues the OPPOSITE change,
            // racing the first mutation on the network. Whichever request's
            // response lands last silently wins, which can look exactly like
            // "I tapped it and it un-checked itself" even though both taps
            // were the user's own input. Ignore a tap on a card that already
            // has a toggle in flight instead of queuing a second, conflicting one.
            if (pendingToggleIds.has(c.id)) return;
            setPendingToggleIds(prev => new Set(prev).add(c.id));
            const wasOwned = ownedAll.has(c.id);
            if (!wasOwned) {
              const completedTypes = typesCompletedByToggle(c, cards, ownedAll, typeGroups);
              const events: CaptureEvent[] = completedTypes.map(t => ({ id: `type-${t}-${c.id}`, kind: 'type', type: t }));
              if (events.length === 0) {
                const tier = classifyRarity(c.rarity);
                if (tier !== 'basic') {
                  events.push({
                    id: `rarity-${c.id}`, kind: 'rarity', tier, rarityLabel: c.rarity ?? '',
                    imageSmall: c.image_small,
                  });
                }
              }
              if (events.length > 0) setCaptureQueue(q => [...q, ...events]);
            }
            toggleOwned.mutate(
              { cardId: c.id, currentlyOwned: wasOwned, rarity: c.rarity },
              {
                onSuccess: () => qc.invalidateQueries({ queryKey: ['set_goal_progress', userId, setId] }),
                onSettled: () => setPendingToggleIds(prev => { const next = new Set(prev); next.delete(c.id); return next; }),
              },
            );
          }}
          onToggleWish={c => {
            if (c.dex_num == null) return; // trainer/energy cards aren't tied to a Pokémon — nothing to wishlist
            toggleWish.mutate({ cardId: c.id, currentlyWished: wishedSet.has(c.id), dexNum: c.dex_num });
          }}
          onZoom={c => setZoomCard(c)}
          onOpenDetails={c => setDetailsCard(c)}
          finishesByCard={finishesByCard}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          onToggleSelect={c => setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(c.id)) next.delete(c.id); else next.add(c.id);
            return next;
          })}
        />
      )}
      {!cardsLoading && cards.length > 0 && (
        <Animated.View style={[styles.toolbarWrap, { transform: [{ translateY: toolbarTranslateY }] }]}>
          <View style={styles.toolbar}>
            <Pressable
              onPress={() => (selectionMode ? exitSelectionMode() : setSelectionMode(true))}
              style={[styles.toolbarBtn, selectionMode && styles.toolbarBtnActive]}
              accessibilityRole="button" accessibilityLabel="Sélection multiple">
              <Ionicons name={selectionMode ? 'close' : 'checkbox-outline'} size={17} color={selectionMode ? 'white' : colors.text} />
            </Pressable>
            <Pressable
              onPress={() => setViewMode('grid')}
              style={[styles.toolbarBtn, viewMode === 'grid' && styles.toolbarBtnActive]}
              accessibilityRole="button" accessibilityLabel="Vue grille">
              <Ionicons name="grid" size={17} color={viewMode === 'grid' ? 'white' : colors.text} />
            </Pressable>
            <Pressable
              onPress={() => setViewMode('list')}
              style={[styles.toolbarBtn, viewMode === 'list' && styles.toolbarBtnActive]}
              accessibilityRole="button" accessibilityLabel="Vue liste">
              <Ionicons name="list" size={17} color={viewMode === 'list' ? 'white' : colors.text} />
            </Pressable>
            {viewMode === 'grid' && (
              <Pressable
                onPress={() => setColumns(c => COLUMN_CYCLE[(COLUMN_CYCLE.indexOf(c) + 1) % COLUMN_CYCLE.length])}
                style={styles.toolbarBtn}
                accessibilityRole="button" accessibilityLabel="Changer le nombre de colonnes">
                {columns ? (
                  <Text style={styles.columnsLabel}>×{columns}</Text>
                ) : (
                  <Ionicons name="grid-outline" size={17} color={colors.text} />
                )}
              </Pressable>
            )}
            <Pressable
              onPress={cycleDensity}
              style={styles.toolbarBtn}
              accessibilityRole="button" accessibilityLabel="Changer la densité d'affichage">
              <Ionicons name={HUD_DENSITY_ICON[density]} size={17} color={colors.text} />
            </Pressable>
            <Pressable
              onPress={handleExport}
              disabled={exporting}
              style={styles.toolbarBtn}
              accessibilityRole="button" accessibilityLabel="Exporter en PDF">
              {exporting ? <ActivityIndicator size="small" color={colors.text} /> : <Ionicons name="share-outline" size={17} color={colors.text} />}
            </Pressable>
          </View>
        </Animated.View>
      )}
      {selectionMode && selectedIds.size > 0 && (
        <View style={styles.bulkBar}>
          <Text style={styles.bulkBarText}>{selectedIds.size} sélectionnée{selectedIds.size > 1 ? 's' : ''}</Text>
          <View style={styles.bulkBarActions}>
            <Pressable onPress={exitSelectionMode} style={styles.bulkBarCancel}>
              <Text style={styles.bulkBarCancelText}>Annuler</Text>
            </Pressable>
            <Pressable onPress={confirmBulkAdd} disabled={bulkMarkOwned.isPending} style={[styles.bulkBarConfirm, bulkMarkOwned.isPending && styles.bulkBarConfirmDisabled]}>
              <Text style={styles.bulkBarConfirmText}>{bulkMarkOwned.isPending ? '…' : 'Marquer possédées'}</Text>
            </Pressable>
          </View>
        </View>
      )}
      <CardZoomModal
        card={zoomCard}
        onClose={() => setZoomCard(null)}
        onSwipeNext={() => setZoomCard(c => {
          const i = sortedCards.findIndex(x => x.id === c?.id);
          return i === -1 ? c : sortedCards[(i + 1) % sortedCards.length];
        })}
        onSwipePrev={() => setZoomCard(c => {
          const i = sortedCards.findIndex(x => x.id === c?.id);
          return i === -1 ? c : sortedCards[(i - 1 + sortedCards.length) % sortedCards.length];
        })}
        footer={zoomCard && ownedAll.has(zoomCard.id) ? (
          <EditCopyFooterButton onPress={() => { setDetailsCard(zoomCard); setZoomCard(null); }} />
        ) : undefined}
      />
      <CardCopySheet card={detailsCard} onClose={() => setDetailsCard(null)} />
      <CaptureEffect event={currentCapture} onDone={() => setCaptureQueue(q => q.slice(1))} />
      <TradeMatchPopup
        match={tradeMatch}
        onPropose={() => {
          if (!tradeMatch) return;
          setTradePreset({ cardId: tradeMatch.card.cardId, name: tradeMatch.card.name, imageSmall: tradeMatch.card.imageSmall });
          setTradeTarget({ id: tradeMatch.friendId, displayName: tradeMatch.friendName });
          setTradeMatch(null);
        }}
        onDismiss={() => setTradeMatch(null)}
      />
      <TradeProposalModal
        target={tradeTarget}
        onClose={() => { setTradeTarget(null); setTradePreset(undefined); }}
        initialOffered={tradePreset}
      />
    </SafeAreaView>
  );
}
