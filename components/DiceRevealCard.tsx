import { Animated, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import type { Pokemon } from '@/lib/types';
import { getName } from '@/lib/i18n';
import type { Locale } from '@/lib/locale';
import { useT } from '@/lib/locale';
import { TypeBadge } from '@/components/TypeBadge';
import { useTheme, useThemedStyles, radius, spacing, fonts } from '@/lib/theme';

const CARD_RATIO = 0.72;
const CARD_WIDTH = 220;
const CARD_HEIGHT = CARD_WIDTH / CARD_RATIO;

interface Props {
  pokemon: Pokemon | null;
  locale: Locale;
  /** 0 = mystery face showing, 1 = revealed face showing — parent owns and drives this
   *  (same contract as RarityBurstCard's `appear`/`sparkle`), so a reroll can reset it
   *  to 0 and animate back up without this component knowing about rolls at all. */
  flip: Animated.Value;
}

// Two stacked faces sharing one card-shaped frame, each rotated 180° apart and with
// backfaceVisibility hidden — the standard RN flip-card trick: as the front rotates
// past 90° it disappears, and the back (which started facing away) rotates into view
// at exactly the same moment. No conditional render / crossfade needed.
export function DiceRevealCard({ pokemon, locale, flip }: Props) {
  const t = useT();
  const { colors } = useTheme();
  const styles = useThemedStyles((colors, shadow) => ({
    wrap: { width: CARD_WIDTH, height: CARD_HEIGHT, alignSelf: 'center' as const },
    face: {
      position: 'absolute' as const, width: '100%' as const, height: '100%' as const,
      borderRadius: radius.lg, backfaceVisibility: 'hidden' as const,
      alignItems: 'center' as const, justifyContent: 'center' as const, padding: spacing.md,
      borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, ...shadow.md,
    },
    mysteryMark: { fontSize: 72, fontFamily: fonts.display, color: colors.textDim },
    mysteryLabel: { fontSize: 13, fontFamily: fonts.body, color: colors.textMuted, marginTop: spacing.xs },
    sprite: { width: 120, height: 120 },
    name: { fontSize: 18, fontFamily: fonts.display, color: colors.text, marginTop: spacing.sm, textAlign: 'center' as const },
    num: { fontSize: 13, fontFamily: fonts.mono, color: colors.textMuted },
    typeRow: { flexDirection: 'row' as const, gap: 6, marginTop: spacing.sm },
  }));

  const frontRotate = flip.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] });
  const backRotate = flip.interpolate({ inputRange: [0, 1], outputRange: ['180deg', '360deg'] });

  return (
    <View style={styles.wrap}>
      <Animated.View style={[styles.face, { transform: [{ rotateY: frontRotate }] }]}>
        <Ionicons name="dice-outline" size={40} color={colors.textDim} />
        <Text style={styles.mysteryMark}>?</Text>
        <Text style={styles.mysteryLabel}>{t('roll.mysteryLabel')}</Text>
      </Animated.View>
      <Animated.View style={[styles.face, { transform: [{ rotateY: backRotate }] }]}>
        {pokemon && (
          <>
            <Image source={{ uri: pokemon.sprite_url }} style={styles.sprite} contentFit="contain" />
            <Text style={styles.name}>{getName(pokemon, locale)}</Text>
            <Text style={styles.num}>#{String(pokemon.num).padStart(4, '0')}</Text>
            <View style={styles.typeRow}>
              {pokemon.types.map(type => <TypeBadge key={type} type={type} />)}
            </View>
          </>
        )}
      </Animated.View>
    </View>
  );
}
