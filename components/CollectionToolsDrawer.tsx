import { useMemo, useRef, useState } from 'react';
import { Animated, View, Text, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Pokeball } from './Pokeball';
import { useTheme, useThemedStyles, radius, spacing, fonts } from '@/lib/theme';
import { useT } from '@/lib/locale';
import { useMotion } from '@/lib/motion';
import { withAlpha } from '@/lib/color-utils';
import { hapticDrawerToggle } from '@/lib/haptics';

export type ToolTab = 'artists' | 'duplicates' | 'trainers' | 'duo' | 'tag';

// Hand-picked illustration crops (landscape-composed, no card frame or
// attack/rules text) — a small rotating pool per tab, one picked at random
// per drawer mount. duo-1/tag-1/trainers-1 are the user's own screenshots;
// the rest are auto-cropped from real card art (text-free art window,
// verified by eye) and user-approved before being added here.
const TOOL_ART: Partial<Record<ToolTab, number[]>> = {
  duo: [
    require('../assets/tools/duo-1.png'),
    require('../assets/tools/duo-2.png'),
    require('../assets/tools/duo-3.png'),
  ],
  tag: [
    require('../assets/tools/tag-1.png'),
    require('../assets/tools/tag-2.png'),
    require('../assets/tools/tag-3.png'),
  ],
  trainers: [
    require('../assets/tools/trainers-1.png'),
    require('../assets/tools/trainers-2.png'),
    require('../assets/tools/trainers-3.png'),
    require('../assets/tools/trainers-4.png'),
  ],
};

// Re-picked every time `openCount` ticks (see animateTo) — a fresh roll each
// time the drawer opens, not just once for the whole session. Stays steady
// while a single open/close cycle is in progress (no reshuffling mid-drag).
function useToolArt(tab: ToolTab, openCount: number): number | undefined {
  return useMemo(() => {
    const pool = TOOL_ART[tab];
    if (!pool || pool.length === 0) return undefined;
    return pool[Math.floor(Math.random() * pool.length)];
  }, [tab, openCount]);
}

interface Props {
  /** Currently active tool subtab, if any — highlights the matching tile. */
  activeTab: ToolTab | null;
  onSelect: (tab: ToolTab) => void;
}

const DRAWER_WIDTH_RATIO = 0.78;
const DRAWER_MAX_WIDTH = 320;
const TAB_SIZE = 44;
// Fraction of the drawer's width a drag has to cross before release snaps it
// open instead of springing back closed — a binder-tab pull, not a toggle.
const OPEN_THRESHOLD = 0.35;

// Step 2 of the progressive Favoris redesign (step 1 was a plain button +
// bottom sheet, see git history) — a small Pokeball tab stuck to the right
// edge, styled like a binder page-divider, that the user pulls to reveal the
// curated-TCG-index tools (Duos/Tag/Dresseurs/Artistes/Doublons). The tab
// rides along the drawer panel's own leading edge (it's a child of the
// panel, offset to poke out past its left border), so one Animated.Value
// driving the panel's translateX moves both at once — no separate tab
// animation to keep in sync.
//
// Driven by RNGH's Gesture API but with React Native's built-in Animated
// (no reanimated in this project) — .setValue() during onUpdate applies
// immediately regardless of useNativeDriver, and the open/close snap uses
// Animated.spring like the rest of the app's motion (see tab-bar-visibility.tsx).
// A plain tap (no drag) toggles it too — a drag-only affordance would be
// both hard to discover and hard to perform precisely on every device.
export function CollectionToolsDrawer({ activeTab, onSelect }: Props) {
  const { width: screenWidth } = useWindowDimensions();
  const { colors } = useTheme();
  const t = useT();
  const { animationsEnabled } = useMotion();

  const drawerWidth = Math.min(screenWidth * DRAWER_WIDTH_RATIO, DRAWER_MAX_WIDTH);
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  // Bumped on every closed->open flip — the art pool re-rolls off this (see
  // useToolArt), so pulling the drawer back out shows a different image each
  // time instead of the same one for the whole session.
  const [openCount, setOpenCount] = useState(0);
  // 0 (closed, panel fully off-screen right) .. drawerWidth (fully open).
  const progress = useRef(new Animated.Value(0)).current;
  const dragStartProgress = useRef(0);

  const animateTo = (isOpen: boolean) => {
    // Only a real open<->closed flip clicks/re-rolls — dragging further into
    // an already-open drawer and releasing shouldn't buzz or reshuffle again.
    if (isOpen !== openRef.current) {
      hapticDrawerToggle();
      if (isOpen) setOpenCount(n => n + 1);
    }
    openRef.current = isOpen;
    setOpen(isOpen);
    const toValue = isOpen ? drawerWidth : 0;
    if (!animationsEnabled) { progress.setValue(toValue); return; }
    Animated.spring(progress, { toValue, useNativeDriver: true, bounciness: 4 }).start();
  };

  const panGesture = Gesture.Pan()
    .minDistance(6)
    .onStart(() => { dragStartProgress.current = openRef.current ? drawerWidth : 0; })
    .onUpdate((e) => {
      // Dragging left (negative translationX) pulls the drawer open.
      const next = Math.max(0, Math.min(drawerWidth, dragStartProgress.current - e.translationX));
      progress.setValue(next);
    })
    .onEnd((e) => {
      const current = dragStartProgress.current - e.translationX;
      animateTo(current > drawerWidth * OPEN_THRESHOLD);
    });

  const tapGesture = Gesture.Tap().onEnd(() => animateTo(!openRef.current));
  const tabGesture = Gesture.Race(tapGesture, panGesture);

  const translateX = progress.interpolate({ inputRange: [0, drawerWidth], outputRange: [drawerWidth, 0] });
  const backdropOpacity = progress.interpolate({ inputRange: [0, drawerWidth], outputRange: [0, 0.45] });

  const duoArt = useToolArt('duo', openCount);
  const tagArt = useToolArt('tag', openCount);
  const trainerArt = useToolArt('trainers', openCount);

  const tiles: { key: ToolTab; label: string; art?: number; icon?: keyof typeof Ionicons.glyphMap }[] = [
    { key: 'duo', label: t('favorites.tabDuo'), art: duoArt },
    { key: 'tag', label: t('favorites.tabTag'), art: tagArt },
    { key: 'trainers', label: t('favorites.tabTrainers'), art: trainerArt },
    { key: 'artists', label: t('favorites.tabArtists'), icon: 'color-palette-outline' },
    { key: 'duplicates', label: t('favorites.tabDuplicates'), icon: 'copy-outline' },
  ];

  const styles = useThemedStyles((colors, shadow) => ({
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
    panel: {
      position: 'absolute' as const, top: '18%' as const, bottom: '10%' as const, right: 0,
      width: drawerWidth, backgroundColor: colors.surface,
      borderTopLeftRadius: radius.bubble, borderBottomLeftRadius: radius.bubble,
      ...shadow.md,
    },
    tab: {
      position: 'absolute' as const, top: '50%' as const, marginTop: -TAB_SIZE / 2, left: -TAB_SIZE * 0.6,
      width: TAB_SIZE, height: TAB_SIZE, borderRadius: TAB_SIZE / 2,
      backgroundColor: colors.primary, alignItems: 'center' as const, justifyContent: 'center' as const,
      ...shadow.md,
    },
    header: { padding: spacing.md, paddingBottom: spacing.sm },
    title: { fontSize: 15, fontFamily: fonts.display, color: colors.text },
    grid: {
      flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing.sm,
      paddingHorizontal: spacing.md, paddingBottom: spacing.md,
    },
    tile: {
      width: '47%' as const, aspectRatio: 1.5, borderRadius: radius.lg, overflow: 'hidden' as const,
      backgroundColor: colors.surfaceAlt, justifyContent: 'flex-end' as const,
    },
    tileActive: { borderWidth: 2, borderColor: colors.primary },
    tileImg: { position: 'absolute' as const, top: 0, left: 0, width: '100%' as const, height: '100%' as const },
    iconWrap: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const },
    tileLabelWrap: { padding: 6 },
    tileLabel: { fontSize: 12, fontFamily: fonts.bodyBold, color: 'white' },
  }));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]} pointerEvents={open ? 'auto' : 'none'}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => animateTo(false)} accessibilityLabel={t('favorites.a11yCloseTools')} />
      </Animated.View>

      <Animated.View style={[styles.panel, { transform: [{ translateX }] }]}>
        <GestureDetector gesture={tabGesture}>
          <View
            style={styles.tab}
            accessibilityRole="button"
            accessibilityLabel={t(open ? 'favorites.a11yCloseTools' : 'favorites.a11yOpenTools')}>
            <Pokeball size={20} />
          </View>
        </GestureDetector>

        <View style={styles.header}>
          <Text style={styles.title}>{t('favorites.toolsSheetTitle')}</Text>
        </View>
        <View style={styles.grid}>
          {tiles.map(tile => (
            <Pressable
              key={tile.key}
              onPress={() => { onSelect(tile.key); animateTo(false); }}
              style={[styles.tile, activeTab === tile.key && styles.tileActive]}>
              {tile.art ? (
                <>
                  <Image source={tile.art} style={styles.tileImg} contentFit="cover" />
                  <LinearGradient
                    colors={[withAlpha('#000000', 0), withAlpha('#000000', 0.75)]}
                    start={{ x: 0, y: 0.3 }} end={{ x: 0, y: 1 }}
                    style={StyleSheet.absoluteFill}
                  />
                </>
              ) : tile.icon ? (
                <View style={styles.iconWrap}>
                  <Ionicons name={tile.icon} size={26} color={colors.textMuted} />
                </View>
              ) : null}
              <View style={styles.tileLabelWrap}>
                <Text style={styles.tileLabel} numberOfLines={1}>{tile.label}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      </Animated.View>
    </View>
  );
}
