import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import pokedexData from '@/data/pokedex.json';
import type { Pokemon, PokemonType } from '@/lib/types';
import { useSession } from '@/lib/auth';
import { useUserDex } from '@/lib/collection';
import { useTcgIndex, useTcgSets, useTcgRarities } from '@/lib/tcg-index';
import { applyPokedexPipeline } from '@/lib/pokedex-list';
import { GENERATIONS, getGenerationLabel } from '@/lib/generations';
import { TYPE_LABEL_FR, getTypeLabel } from '@/lib/types-colors';
import { setFlagLabel } from '@/lib/tcg-set-labels';
import { withReturnTo } from '@/lib/navigation';
import { playChime } from '@/lib/chime';
import { hapticRevealSuccess } from '@/lib/haptics';
import { useMotion } from '@/lib/motion';
import { useRollWheelAnimation } from '@/lib/roll-settings';
import { toast } from '@/lib/toast';
import { useLocale, useT } from '@/lib/locale';
import { useTheme, useThemedStyles, radius, spacing, fonts, TAB_BAR_CLEARANCE } from '@/lib/theme';
import { DiceRevealCard } from '@/components/DiceRevealCard';
import { PickerModal, MultiPickerModal, type PickerOption } from '@/components/SearchFilterBar';

const POKEDEX = pokedexData as Pokemon[];

type Mode = 'national' | 'set';

export default function RollScreen() {
  const router = useRouter();
  const { session } = useSession();
  const userId = session?.user.id;
  const { locale } = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const { animationsEnabled } = useMotion();

  const styles = useThemedStyles((colors, shadow) => ({
    screen: { flex: 1, backgroundColor: colors.bg },
    content: { padding: spacing.md, gap: spacing.md, paddingBottom: TAB_BAR_CLEARANCE },
    title: { fontSize: 22, fontFamily: fonts.display, color: colors.text },
    subtitle: { fontSize: 13, fontFamily: fonts.body, color: colors.textMuted },
    segmentRow: { flexDirection: 'row' as const, gap: spacing.sm },
    segment: { flex: 1, paddingVertical: spacing.sm, borderRadius: radius.lg, alignItems: 'center' as const, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
    segmentActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    segmentText: { fontSize: 13, fontFamily: fonts.bodyBold, color: colors.textMuted },
    segmentTextActive: { color: 'white' },
    setChip: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.lg, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
    setChipText: { fontSize: 14, fontFamily: fonts.body, color: colors.text },
    wheelToggleRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
    wheelToggleLabel: { fontSize: 13, fontFamily: fonts.body, color: colors.text },
    sectionLabel: { fontSize: 12, fontFamily: fonts.bodyBold, color: colors.textMuted, textTransform: 'uppercase' as const },
    chipRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6 },
    chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
    chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 12, fontFamily: fonts.body, color: colors.textMuted },
    chipTextActive: { color: 'white', fontFamily: fonts.bodyBold },
    poolCount: { fontSize: 12, fontFamily: fonts.mono, color: colors.textMuted, textAlign: 'center' as const },
    rollBtn: { flexDirection: 'row' as const, gap: spacing.sm, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: colors.primary, paddingVertical: spacing.md, borderRadius: radius.lg, ...shadow.sm },
    rollBtnDisabled: { opacity: 0.5 },
    rollBtnText: { fontSize: 15, fontFamily: fonts.bodyBold, color: 'white' },
    detailBtn: { alignItems: 'center' as const, paddingVertical: spacing.sm },
    detailBtnText: { fontSize: 14, fontFamily: fonts.body, color: colors.primary },
  }));

  const { data: owned = new Set<number>() } = useUserDex(userId);
  const { data: tcgIndex = new Map() } = useTcgIndex();
  const { data: sets = [] } = useTcgSets();
  const { data: rarities = [] } = useTcgRarities();

  const [mode, setMode] = useState<Mode>('national');
  const [setFilter, setSetFilter] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<PokemonType[]>([]);
  const [generationFilter, setGenerationFilter] = useState<number[]>([]);
  const [rarityFilter, setRarityFilter] = useState<string | null>(null);
  const [openPicker, setOpenPicker] = useState<null | 'set' | 'type' | 'gen' | 'rarity'>(null);

  // `shownPokemon` is whatever the card currently displays — during a wheel spin
  // this flips through decoys before landing on the real pick; `settled` gates the
  // reroll label / "Voir sa fiche" link so they only appear once the wheel (or the
  // instant reveal) has actually finished, not mid-spin.
  const [shownPokemon, setShownPokemon] = useState<Pokemon | null>(null);
  const [settled, setSettled] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const flip = useRef(new Animated.Value(0)).current;
  const spinTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { wheelEnabled, setWheelEnabled } = useRollWheelAnimation();

  useEffect(() => () => { if (spinTimeoutRef.current) clearTimeout(spinTimeoutRef.current); }, []);

  const activeSetFilter = mode === 'set' ? setFilter : null;

  const pool = useMemo(() => applyPokedexPipeline(
    POKEDEX, owned, tcgIndex,
    { search: '', statusFilter: 'missing', typeFilter, setFilter: activeSetFilter, rarityFilter, generationFilter, sort: 'num-asc' },
    owned, locale,
  ), [owned, tcgIndex, typeFilter, activeSetFilter, rarityFilter, generationFilter, locale]);

  const canRoll = mode === 'national' || !!setFilter;

  // Quadratic ease-out: ticks start fast (~55ms apart) and stretch out toward
  // ~420ms by the end, so the sequence visually "slows down" like a roulette
  // wheel losing momentum rather than stopping at a constant rate.
  const WHEEL_TICKS = 16;
  const tickDelay = (i: number) => Math.min(55 + i * i * 2.4, 420);

  const settle = (final: Pokemon) => {
    setShownPokemon(final);
    setSpinning(false);
    setSettled(true);
    playChime('dex');
    hapticRevealSuccess();
  };

  const roll = () => {
    if (!canRoll) { toast(t('roll.needSet')); return; }
    if (pool.length === 0) { toast(t('roll.poolEmpty')); return; }
    if (spinTimeoutRef.current) { clearTimeout(spinTimeoutRef.current); spinTimeoutRef.current = null; }

    const final = pool[Math.floor(Math.random() * pool.length)];

    if (!animationsEnabled) {
      flip.setValue(1);
      settle(final);
      return;
    }

    // The mystery -> revealed flip always plays once up front, whether or not
    // the wheel spin runs — it's what reopens the card for a reroll.
    setSettled(false);
    flip.setValue(0);
    Animated.timing(flip, { toValue: 1, duration: 350, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();

    if (!wheelEnabled) {
      settle(final);
      return;
    }

    setSpinning(true);
    const decoys = Array.from({ length: WHEEL_TICKS - 1 }, () => pool[Math.floor(Math.random() * pool.length)]);
    const sequence = [...decoys, final];
    let i = 0;
    const step = () => {
      setShownPokemon(sequence[i]);
      i++;
      if (i < sequence.length) {
        spinTimeoutRef.current = setTimeout(step, tickDelay(i));
      } else {
        settle(final);
      }
    };
    step();
  };

  const setOptions: PickerOption[] = sets.map(s => ({ id: s.id, label: setFlagLabel(s.name, s.region, s.id) }));
  const typeOptions: PickerOption[] = (Object.keys(TYPE_LABEL_FR) as PokemonType[]).map(ty => ({ id: ty, label: getTypeLabel(ty, locale) }));
  const genOptions: PickerOption[] = GENERATIONS.map(g => ({ id: String(g.gen), label: getGenerationLabel(g, locale) }));
  const rarityOptions: PickerOption[] = rarities.map(r => ({ id: r, label: r }));
  const chosenSetLabel = setFilter ? setOptions.find(s => s.id === setFilter)?.label ?? setFilter : t('roll.chooseSet');

  const genChipLabel = generationFilter.length === 0 ? t('search.generationLabel')
    : generationFilter.length === 1 ? `Gen ${generationFilter[0]}`
    : t('search.genChipCount', { n: generationFilter.length });
  const typeChipLabel = typeFilter.length === 0 ? t('search.typeLabel')
    : typeFilter.length === 1 ? t('search.typeChip', { value: getTypeLabel(typeFilter[0], locale) })
    : t('search.typeChipCount', { n: typeFilter.length });
  const rarityChipLabel = rarityFilter ? t('search.rarityChip', { value: rarityFilter }) : t('search.rarityLabel');

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View>
          <Text style={styles.title}>{t('roll.title')}</Text>
          <Text style={styles.subtitle}>{t('roll.subtitle')}</Text>
        </View>

        <View style={styles.segmentRow}>
          <Pressable
            onPress={() => setMode('national')}
            style={[styles.segment, mode === 'national' && styles.segmentActive]}>
            <Text style={[styles.segmentText, mode === 'national' && styles.segmentTextActive]}>{t('roll.modeNational')}</Text>
          </Pressable>
          <Pressable
            onPress={() => setMode('set')}
            style={[styles.segment, mode === 'set' && styles.segmentActive]}>
            <Text style={[styles.segmentText, mode === 'set' && styles.segmentTextActive]}>{t('roll.modeSet')}</Text>
          </Pressable>
        </View>

        {mode === 'set' && (
          <Pressable onPress={() => setOpenPicker('set')} style={styles.setChip}>
            <Text style={styles.setChipText}>{chosenSetLabel}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </Pressable>
        )}

        <View style={{ gap: spacing.sm }}>
          <Text style={styles.sectionLabel}>{t('roll.refineFilters')}</Text>
          <View style={styles.chipRow}>
            <Pressable onPress={() => setOpenPicker('gen')} style={[styles.chip, generationFilter.length > 0 && styles.chipActive]}>
              <Text style={[styles.chipText, generationFilter.length > 0 && styles.chipTextActive]}>{genChipLabel}</Text>
            </Pressable>
            <Pressable onPress={() => setOpenPicker('type')} style={[styles.chip, typeFilter.length > 0 && styles.chipActive]}>
              <Text style={[styles.chipText, typeFilter.length > 0 && styles.chipTextActive]}>{typeChipLabel}</Text>
            </Pressable>
            <Pressable onPress={() => setOpenPicker('rarity')} style={[styles.chip, !!rarityFilter && styles.chipActive]}>
              <Text style={[styles.chipText, !!rarityFilter && styles.chipTextActive]}>{rarityChipLabel}</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.wheelToggleRow}>
          <Text style={styles.wheelToggleLabel}>{t('roll.wheelToggleLabel')}</Text>
          <Switch value={wheelEnabled} onValueChange={setWheelEnabled} />
        </View>

        <Text style={styles.poolCount}>{t('roll.poolCount', { n: pool.length })}</Text>

        <DiceRevealCard pokemon={shownPokemon} flip={flip} locale={locale} />

        <Pressable
          onPress={roll}
          disabled={!canRoll || pool.length === 0 || spinning}
          style={[styles.rollBtn, (!canRoll || pool.length === 0 || spinning) && styles.rollBtnDisabled]}>
          <Ionicons name="dice" size={20} color="white" />
          <Text style={styles.rollBtnText}>{shownPokemon ? t('roll.rerollCta') : t('roll.rollCta')}</Text>
        </Pressable>

        {settled && shownPokemon && (
          <Pressable
            onPress={() => router.push(withReturnTo(`/pokemon/${shownPokemon.num}`, '/roll') as never)}
            style={styles.detailBtn}>
            <Text style={styles.detailBtnText}>{t('roll.viewDetail')}</Text>
          </Pressable>
        )}
      </ScrollView>

      <PickerModal
        visible={openPicker === 'set'}
        title={t('search.setTcgTitle')}
        options={setOptions}
        selectedId={setFilter}
        onSelect={setSetFilter}
        onClose={() => setOpenPicker(null)}
      />
      <MultiPickerModal
        visible={openPicker === 'type'}
        title={t('search.typeLabel')}
        options={typeOptions}
        selectedIds={typeFilter}
        onToggle={(id) => {
          const ty = id as PokemonType;
          setTypeFilter(f => f.includes(ty) ? f.filter(x => x !== ty) : [...f, ty]);
        }}
        onClear={() => setTypeFilter([])}
        onClose={() => setOpenPicker(null)}
      />
      <MultiPickerModal
        visible={openPicker === 'gen'}
        title={t('search.generationLabel')}
        options={genOptions}
        selectedIds={generationFilter.map(String)}
        onToggle={(id) => {
          const g = parseInt(id, 10);
          setGenerationFilter(f => f.includes(g) ? f.filter(x => x !== g) : [...f, g]);
        }}
        onClear={() => setGenerationFilter([])}
        onClose={() => setOpenPicker(null)}
      />
      <PickerModal
        visible={openPicker === 'rarity'}
        title={t('search.rarityLabel')}
        options={rarityOptions}
        selectedId={rarityFilter}
        onSelect={setRarityFilter}
        onClose={() => setOpenPicker(null)}
      />
    </SafeAreaView>
  );
}
