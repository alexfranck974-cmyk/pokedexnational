import { memo } from 'react';
import { View, Text, Pressable } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import type { Pokemon } from '@/lib/types';
import { getName } from '@/lib/i18n';
import { useLocale } from '@/lib/locale';
import { useHudDensity } from '@/lib/hud-density';
import { eurFormatter } from '@/lib/trades';
import { useTheme, useThemedStyles, radius, fonts } from '@/lib/theme';
import { Pokeball } from '@/components/Pokeball';

interface Props {
  pokemon: Pokemon;
  owned: boolean;
  collected?: boolean;
  ownedCardImage?: string;
  cardCount?: number;
  /** Shown instead of cardCount when the value toggle (SearchFilterBar) is on. */
  priceEur?: number | null;
  wishedInDex?: boolean;
  /** National Pokédex "locate" search (PokedexGrid's locateNum) — a ring
   * around the art so the tile reads at a glance against its neighbors,
   * without filtering them out of view. */
  highlighted?: boolean;
  /** Binder/"page" view only (PokedexPager) — strips the per-tile padding,
   * shadow, and num/name/count text so neighboring tiles sit edge-to-edge
   * instead of reading as separate floating bubbles, and the card art fills
   * as much of the slot as possible. Plain (theme-independent) style object
   * below, applied at the JSX level rather than inside useThemedStyles, per
   * the memoization gotcha (factory only recomputes on [colors, shadow]). */
  dense?: boolean;
  /** Takes the Pokémon's dex num rather than being pre-bound by the caller —
   * keeps this a stable function reference across re-renders (same callback
   * passed straight through from the grid/pager) so PokemonTile's memo below
   * actually has a chance to skip re-rendering unaffected tiles, instead of
   * every tile getting a fresh onPress closure every render regardless of
   * whether its own props changed. */
  onPress: (num: number) => void;
  onZoom?: (num: number) => void;
}

const DENSE_TILE_OVERRIDE = { padding: 1, aspectRatio: 0.72 };

function PokemonTileComponent({ pokemon, owned, collected, ownedCardImage, cardCount, priceEur, wishedInDex, highlighted, dense, onPress, onZoom }: Props) {
  const useCard = owned && !!ownedCardImage;
  // "In color" reflects owning ANY card for this species (the ledger); the card-art
  // swap / Pokéball badge / count below stay gated on `owned` — the one specifically
  // chosen as the official National Dex card.
  const inColor = collected ?? owned;
  const { colors } = useTheme();
  const { locale } = useLocale();
  const { density } = useHudDensity();

  const styles = useThemedStyles((colors, shadow) => ({
    // Image region is card-shaped (aspectRatio 0.72, same as binder slots/CardTile)
    // rather than square, so real card art fills the frame instead of letterboxing.
    // Tile ratio is derived from that: taller image + the num/name/count lines below.
    tile: { flex: 1, aspectRatio: 0.54, padding: 6, alignItems: 'center' as const, justifyContent: 'flex-start' as const },
    tileOwned: { ...shadow.sm },
    pressed: { transform: [{ scale: 0.95 }] },
    spriteWrap: { width: '100%' as const, aspectRatio: 0.72, position: 'relative' as const, backgroundColor: colors.surfaceAlt, borderRadius: radius.md },
    spriteMissing: { opacity: 0.55 },
    // "Locate" search ring — layered on top of either art style (sprite or
    // real owned card) rather than two separate variants, see highlighted prop.
    highlightRing: { borderWidth: 3, borderColor: colors.primary, ...shadow.md },
    holoBorder: { width: '100%' as const, aspectRatio: 0.72, borderRadius: radius.md, padding: 2 },
    holoInner: {
      flex: 1, borderRadius: radius.md - 2, backgroundColor: colors.surfaceAlt,
      overflow: 'hidden' as const, position: 'relative' as const,
    },
    sprite: { width: '100%' as const, height: '100%' as const },
    ownedBadge: { position: 'absolute' as const, top: 2, right: 2 },
    wishBadge: {
      position: 'absolute' as const, top: 2, left: 2, backgroundColor: colors.surface,
      borderRadius: radius.pill, width: 20, height: 20, alignItems: 'center' as const, justifyContent: 'center' as const,
      ...shadow.sm,
    },
    wishText: { color: colors.danger, fontSize: 12, fontWeight: '700' as const, lineHeight: 14 },
    num: { fontSize: 10, fontFamily: fonts.mono, color: colors.textMuted, marginTop: 4 },
    name: { fontSize: 12, fontFamily: fonts.bodyBold, textAlign: 'center' as const, color: colors.text },
    textDim: { color: colors.textDim },
    cardCount: { fontSize: 10, fontFamily: fonts.mono, color: colors.success },
  }));

  const badges = (
    <>
      {owned && <View style={styles.ownedBadge}><Pokeball size={22} /></View>}
      {wishedInDex && (
        <View style={styles.wishBadge}>
          <Text style={styles.wishText}>♥</Text>
        </View>
      )}
    </>
  );

  return (
    <Pressable
      onPress={() => onPress(pokemon.num)}
      onLongPress={owned ? () => onZoom?.(pokemon.num) : undefined}
      delayLongPress={350}
      style={({ pressed }) => [styles.tile, dense && DENSE_TILE_OVERRIDE, owned && !dense && styles.tileOwned, pressed && styles.pressed]}>
      {useCard ? (
        // Real owned card art gets a foil-style gradient edge — a sprite alone doesn't.
        <LinearGradient
          colors={[colors.primary, colors.warning, colors.primary]}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={[styles.holoBorder, highlighted && styles.highlightRing]}>
          <View style={styles.holoInner}>
            <Image source={{ uri: ownedCardImage }} style={styles.sprite} contentFit="contain" />
            {badges}
          </View>
        </LinearGradient>
      ) : (
        <View style={[styles.spriteWrap, !inColor && styles.spriteMissing, highlighted && styles.highlightRing]}>
          <Image
            source={{ uri: pokemon.sprite_url }}
            style={styles.sprite}
            contentFit="contain"
            tintColor={!inColor ? colors.textDim : undefined}
          />
          {badges}
        </View>
      )}
      {!dense && density !== 'minimal' && (
        <>
          <Text style={[styles.num, !inColor && styles.textDim]}>
            #{String(pokemon.num).padStart(4, '0')}
          </Text>
          <Text style={[styles.name, !inColor && styles.textDim]} numberOfLines={1}>
            {getName(pokemon, locale)}
          </Text>
        </>
      )}
      {!dense && density !== 'minimal' && (
        density === 'detailed' && owned && priceEur !== undefined ? (
          <Text style={styles.cardCount} numberOfLines={1}>{priceEur == null ? '—' : eurFormatter(locale).format(priceEur)}</Text>
        ) : (
          owned && cardCount !== undefined && cardCount > 0 && (
            <Text style={styles.cardCount}>×{cardCount}</Text>
          )
        )
      )}
    </Pressable>
  );
}

export const PokemonTile = memo(PokemonTileComponent);
