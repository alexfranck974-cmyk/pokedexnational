import { useMemo, type ReactNode } from 'react';
import { Modal, Text, View, Pressable, PanResponder, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useThemedStyles, fonts, radius, spacing } from '@/lib/theme';
import { useModalBackClose } from '@/lib/useModalBackClose';
import { useBackdropDepth } from '@/lib/modal-backdrop';

export interface ZoomableCard {
  image_small: string;
  image_large?: string | null;
}

interface Props {
  card: ZoomableCard | null;
  caption?: string;
  /** Name of the TCG set/expansion this card belongs to — when paired with
   * `onOpenSet`, shows a small tappable pill under the caption linking to
   * that set's own screen. Omit both on screens where the link would be
   * redundant (e.g. already browsing that set) or the set isn't known here. */
  setLabel?: string;
  onOpenSet?: () => void;
  /** Extra content below the caption (e.g. a "Proposer un échange" action on a
   * friend's profile) — omit to keep the modal purely a viewer, as elsewhere. */
  footer?: ReactNode;
  onClose: () => void;
  onSwipeNext?: () => void;
  onSwipePrev?: () => void;
}

const SWIPE_THRESHOLD = 50;
const TAP_TOLERANCE = 8;

export function CardZoomModal({ card, caption, setLabel, onOpenSet, footer, onClose, onSwipeNext, onSwipePrev }: Props) {
  const { width, height } = useWindowDimensions();
  // Keyed on isOpen (not `card` itself) so browsing between cards via swipe
  // doesn't push/pop a history entry per card.
  const isOpen = card !== null;
  const hasBackdropBeneath = useBackdropDepth(isOpen);
  const styles = useThemedStyles((colors) => ({
    // touchAction (RNW-only, absent from RN's ViewStyle type — same cast
    // pattern as pokemon/[num].tsx's userSelect:'none' fix) stops a swipe
    // started on this backdrop from also being read as a native browser
    // scroll gesture on whatever's underneath (the Pokédex grid's own
    // FlashList) — PanResponder claims the gesture for swipe-to-browse/
    // tap-to-close, but without this the browser's default touch handling
    // ran alongside it, letting the same drag scroll the grid or trigger a
    // tile press through the modal (2026-09-06).
    backdrop: {
      flex: 1, backgroundColor: colors.backdrop,
      alignItems: 'center' as const, justifyContent: 'center' as const,
      touchAction: 'none',
    } as any,
    caption: {
      marginTop: spacing.sm, fontSize: 17, fontFamily: fonts.display, color: 'white',
      textAlign: 'center' as const, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 6,
    },
    setLink: {
      marginTop: spacing.xs, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4,
      paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.14)',
    },
    setLinkText: { fontSize: 13, fontFamily: fonts.bodyBold, color: 'white' },
  }));

  useModalBackClose(isOpen, onClose);

  // Single responder handles both tap-to-close and swipe-to-browse — claiming it
  // on the same gesture avoids a nested Pressable racing a child PanResponder
  // (which let a swipe get misread as a tap that closed the modal).
  const pan = useMemo(
    () => PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderRelease: (_, g) => {
        if (g.dx <= -SWIPE_THRESHOLD && onSwipeNext) onSwipeNext();
        else if (g.dx >= SWIPE_THRESHOLD && onSwipePrev) onSwipePrev();
        else if (Math.abs(g.dx) < TAP_TOLERANCE && Math.abs(g.dy) < TAP_TOLERANCE) onClose();
      },
    }),
    [onClose, onSwipeNext, onSwipePrev],
  );

  if (!card) return null;
  const src = card.image_large ?? card.image_small;
  const maxW = Math.min(width * 0.9, 500);
  const maxH = Math.min(height * 0.78, 650);
  // Fit tightly to the standard TCG card ratio instead of a fixed box — a
  // fixed height left letterbox slack around the (narrower) card art, which
  // pushed the caption well below the card's actual visible bottom edge.
  const CARD_RATIO = 0.72;
  let renderW = maxW;
  let renderH = renderW / CARD_RATIO;
  if (renderH > maxH) { renderH = maxH; renderW = renderH * CARD_RATIO; }
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.backdrop, hasBackdropBeneath && { backgroundColor: 'transparent' }]} {...pan.panHandlers}>
        <Image
          source={{ uri: src }}
          style={{ width: renderW, height: renderH }}
          contentFit="contain"
        />
        {caption && <Text style={styles.caption}>{caption}</Text>}
        {setLabel && onOpenSet && (
          <Pressable onPress={onOpenSet} style={styles.setLink} hitSlop={8}>
            <Ionicons name="albums-outline" size={14} color="white" />
            <Text style={styles.setLinkText}>{setLabel}</Text>
            <Ionicons name="chevron-forward" size={14} color="white" />
          </Pressable>
        )}
        {footer}
      </View>
    </Modal>
  );
}
