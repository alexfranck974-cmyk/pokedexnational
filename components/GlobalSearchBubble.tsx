import { useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, FlatList, Modal, Platform, KeyboardAvoidingView } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, usePathname } from 'expo-router';
import pokedexData from '@/data/pokedex.json';
import type { Pokemon } from '@/lib/types';
import { getName } from '@/lib/i18n';
import { withReturnTo } from '@/lib/navigation';
import { useTcgSets } from '@/lib/tcg-index';
import { setFlagLabel } from '@/lib/tcg-set-labels';
import { useLocale, useT } from '@/lib/locale';
import { useTheme, useThemedStyles, radius, spacing, fonts } from '@/lib/theme';
import { useBackdropDepth } from '@/lib/modal-backdrop';

const POKEDEX = pokedexData as Pokemon[];

function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

type SearchResult =
  | { type: 'pokemon'; key: string; num: number; label: string; sprite: string }
  | { type: 'set'; key: string; id: string; label: string; symbol: string | null; cardCount: number };

// Floating action button visible on every (app) screen (rendered once from
// app/(app)/_layout.tsx) — a quick way to jump straight to a Pokémon's detail
// page or a TCG set's page (Extensions catalog / Collection), without first
// navigating to the Pokédex or Collection tab. Deliberately a simple name/
// number lookup, not the Pokédex's own full filter set — this is a shortcut,
// not a replacement for SearchFilterBar.
export function GlobalSearchBubble({ style }: { style?: object }) {
  const router = useRouter();
  const pathname = usePathname();
  const { locale } = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const { data: sets = [] } = useTcgSets();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const results = useMemo(() => {
    const q = normalize(query.trim());
    if (!q) return [];
    const pokemonResults: SearchResult[] = POKEDEX
      .filter(p => {
        const numMatch = String(p.num).padStart(4, '0').includes(q) || String(p.num).includes(q);
        return numMatch || normalize(getName(p, locale)).includes(q);
      })
      .slice(0, 20)
      .map(p => ({ type: 'pokemon', key: `p${p.num}`, num: p.num, label: getName(p, locale), sprite: p.sprite_url }));
    const setResults: SearchResult[] = sets
      .filter(s => normalize(s.name).includes(q) || normalize(setFlagLabel(s.name, s.region, s.id)).includes(q))
      .slice(0, 15)
      .map(s => ({ type: 'set', key: `s${s.id}`, id: s.id, label: setFlagLabel(s.name, s.region, s.id), symbol: s.symbol, cardCount: s.cardCount }));
    return [...pokemonResults, ...setResults];
  }, [query, locale, sets]);

  const close = () => { setOpen(false); setQuery(''); };
  const select = (item: SearchResult) => {
    close();
    if (item.type === 'pokemon') {
      // Jumps to the Pokémon's spot in the full National Pokédex grid (scroll +
      // highlight, see PokedexGrid's locateNum) instead of opening its detail
      // page directly — browsing from search is meant to show where it sits
      // among the rest of the dex, same reasoning as the grid's own inline
      // search/locate feature this reuses via the `locate` param.
      router.push(`/pokedex?locate=${item.num}` as never);
    } else {
      router.push(withReturnTo(`/pinned-set/${item.id}`, pathname) as never);
    }
  };

  const insets = useSafeAreaInsets();
  const hasBackdropBeneath = useBackdropDepth(open);
  const styles = useThemedStyles((colors, shadow) => ({
    fab: {
      width: 44, height: 44, borderRadius: radius.pill,
      borderWidth: 1, borderColor: colors.border, alignItems: 'center' as const, justifyContent: 'center' as const,
      backgroundColor: colors.surface, ...shadow.md,
    },
    // Anchored from the TOP (not the bottom) — a bottom sheet here used to sit
    // flush with the screen's bottom edge, where Android's gesture/button nav
    // bar lives: with no inset awareness, the input and the last results rows
    // rendered right underneath it, effectively hidden. Starting right below
    // the status bar/notch instead sidesteps that entirely and keeps the input
    // reachable without fighting the keyboard for space.
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    sheet: {
      marginTop: insets.top, backgroundColor: colors.surface,
      borderBottomLeftRadius: radius.bubble, borderBottomRightRadius: radius.bubble,
      maxHeight: '80%' as const, paddingBottom: spacing.lg,
    },
    header: { flexDirection: 'row' as const, alignItems: 'center' as const, padding: spacing.md, gap: spacing.sm },
    title: { fontSize: 16, fontFamily: fonts.display, color: colors.text, flex: 1 },
    input: {
      marginHorizontal: spacing.md, marginBottom: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 10,
      borderRadius: radius.md, backgroundColor: colors.surfaceAlt, fontSize: 15, fontFamily: fonts.body, color: colors.text,
    },
    row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 8 },
    sprite: { width: 40, height: 40 },
    setIconWrap: { width: 40, height: 40, alignItems: 'center' as const, justifyContent: 'center' as const },
    num: { fontSize: 12, fontFamily: fonts.mono, color: colors.textDim, width: 44 },
    name: { fontSize: 15, fontFamily: fonts.bodyBold, color: colors.text, flex: 1 },
    setCount: { fontSize: 12, fontFamily: fonts.mono, color: colors.textDim },
    empty: { padding: spacing.lg, textAlign: 'center' as const, fontSize: 13, fontFamily: fonts.body, color: colors.textMuted },
  }));

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        style={[styles.fab, style]}
        accessibilityRole="button"
        accessibilityLabel={t('appLayout.a11ySearch')}>
        <Ionicons name="search" size={20} color={colors.text} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
        <Pressable style={[styles.backdrop, hasBackdropBeneath && { backgroundColor: 'transparent' }]} onPress={close}>
          {/* Top-anchored sheet: the keyboard rising from the bottom doesn't
              reach the input up here, but it still eats into the results
              list's visible height — shrinking the sheet's own height (not
              pushing it, there's nothing below to push up into) keeps the
              last visible row above the keyboard instead of under it, on
              both platforms. */}
          <KeyboardAvoidingView behavior="height" style={{ width: '100%' }}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <View style={styles.header}>
              <Text style={styles.title}>{t('globalSearch.title')}</Text>
              <Pressable onPress={close} hitSlop={8} accessibilityRole="button">
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t('globalSearch.placeholder')}
              placeholderTextColor={colors.textDim}
              style={styles.input}
              autoFocus={Platform.OS === 'web'}
              autoCorrect={false}
            />
            <FlatList
              data={results}
              keyExtractor={item => item.key}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: insets.bottom }}
              ListEmptyComponent={query.trim() ? <Text style={styles.empty}>{t('globalSearch.noResults')}</Text> : undefined}
              renderItem={({ item }) => (
                <Pressable style={styles.row} onPress={() => select(item)}>
                  {item.type === 'pokemon' ? (
                    <>
                      <Image source={{ uri: item.sprite }} style={styles.sprite} contentFit="contain" />
                      <Text style={styles.num}>#{String(item.num).padStart(4, '0')}</Text>
                      <Text style={styles.name}>{item.label}</Text>
                    </>
                  ) : (
                    <>
                      {item.symbol ? (
                        <Image source={{ uri: item.symbol }} style={styles.sprite} contentFit="contain" />
                      ) : (
                        <View style={styles.setIconWrap}>
                          <Ionicons name="albums-outline" size={20} color={colors.textMuted} />
                        </View>
                      )}
                      <Text style={styles.name} numberOfLines={1}>{item.label}</Text>
                      <Text style={styles.setCount}>{item.cardCount}</Text>
                    </>
                  )}
                </Pressable>
              )}
            />
          </Pressable>
          </KeyboardAvoidingView>
        </Pressable>
      </Modal>
    </>
  );
}
