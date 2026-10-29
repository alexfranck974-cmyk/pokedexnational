import { useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, FlatList, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSession } from '@/lib/auth';
import { useFriends, type FriendProfile } from '@/lib/friends';
import { useFriendNewsHistory, useReactToFriendNews, type FriendNewsItem } from '@/lib/friend-news';
import { useMyAdditionsHistory } from '@/lib/collection';
import { useFriendLeaderboard } from '@/lib/leaderboard';
import { useUpcomingSets } from '@/lib/upcoming-sets';
import { Avatar } from '@/components/Avatar';
import { NewsRow, NewsGroupRow, groupConsecutiveByAuthor } from '@/components/NewsRow';
import { MyAdditionRow } from '@/components/MyAdditionRow';
import { UpcomingSetsBanner } from '@/components/UpcomingSetsBanner';
import { NewsCommentSheet } from '@/components/NewsCommentSheet';
import { FriendCardReveal } from '@/components/FriendCardReveal';
import { EmptyState } from '@/components/EmptyState';
import { BackButton } from '@/components/BackButton';
import { CHASE_GOLD } from '@/lib/rarity-tiers';
import { useBackTo, enterPokemonDetail } from '@/lib/navigation';
import { useTheme, useThemedStyles, radius, spacing, fonts, TAB_BAR_CLEARANCE } from '@/lib/theme';
import { useT } from '@/lib/locale';

const MEDALS = ['🥇', '🥈', '🥉'];

export default function NewsScreen() {
  const { session } = useSession();
  const userId = session?.user.id;
  const router = useRouter();
  const { colors, heroGradient, heroText, heroTextMuted } = useTheme();
  const t = useT();

  const [tab, setTab] = useState<'friends' | 'mine'>('friends');
  const goBack = useBackTo('/friends');
  const { data: friends = [] } = useFriends(userId);
  const leaderboardIds = useMemo(
    () => userId ? [userId, ...friends.map(f => f.id)] : [],
    [userId, friends],
  );
  const { data: leaderboard = [] } = useFriendLeaderboard(leaderboardIds);
  const friendById = useMemo(() => new Map(friends.map(f => [f.id, f])), [friends]);
  const { data: upcomingSets = [] } = useUpcomingSets();

  const {
    data: historyPages, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading,
  } = useFriendNewsHistory(userId, true);
  const news = useMemo(() => historyPages?.pages.flatMap(p => p.items) ?? [], [historyPages]);
  const groups = useMemo(() => groupConsecutiveByAuthor(news), [news]);

  const {
    data: minePages, fetchNextPage: fetchNextMine, hasNextPage: hasNextMine,
    isFetchingNextPage: isFetchingNextMine, isLoading: mineLoading,
  } = useMyAdditionsHistory(userId, tab === 'mine');
  const mine = useMemo(() => minePages?.pages.flatMap(p => p.items) ?? [], [minePages]);

  const react = useReactToFriendNews();
  const [reveal, setReveal] = useState<FriendNewsItem | null>(null);
  const [commentTarget, setCommentTarget] = useState<string | null>(null);

  const styles = useThemedStyles((colors) => ({
    screen: { flex: 1, backgroundColor: colors.bg },
    hero: { padding: spacing.md, paddingTop: spacing.sm, gap: spacing.xs },
    heroTop: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
    heroTitle: { fontSize: 22, fontFamily: fonts.display, color: heroText },
    leaderboardSection: { paddingVertical: spacing.sm },
    leaderboardTitle: { fontSize: 13, fontFamily: fonts.bodyBold, color: heroTextMuted, paddingHorizontal: spacing.md, marginBottom: spacing.xs },
    leaderboardRow: { paddingHorizontal: spacing.md, gap: spacing.sm },
    leaderboardCard: {
      alignItems: 'center' as const, gap: 4, backgroundColor: colors.overlay, borderRadius: radius.md,
      padding: spacing.sm, width: 76,
    },
    medal: { fontSize: 16, position: 'absolute' as const, top: -6, right: -2 },
    leaderboardName: { fontSize: 11, fontFamily: fonts.bodyBold, color: heroText },
    leaderboardCount: { fontSize: 10, fontFamily: fonts.mono, color: heroTextMuted },
    activeDot: { position: 'absolute' as const, bottom: 2, right: 2, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success },
    list: { padding: spacing.md, paddingBottom: spacing.md + TAB_BAR_CLEARANCE, gap: spacing.sm },
    center: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, padding: spacing.xl },
    tabRow: { flexDirection: 'row' as const, gap: spacing.sm, padding: spacing.md, paddingBottom: 0 },
    tabBtn: {
      flex: 1, alignItems: 'center' as const, paddingVertical: spacing.sm,
      borderRadius: radius.pill, backgroundColor: colors.surface,
    },
    tabBtnActive: { backgroundColor: colors.primary },
    tabBtnText: { fontSize: 13, fontFamily: fonts.bodyBold, color: colors.textMuted },
    tabBtnTextActive: { color: 'white' },
  }));

  return (
    <SafeAreaView style={styles.screen}>
      <LinearGradient colors={heroGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
        <View style={styles.heroTop}>
          <BackButton onPress={goBack} color={heroText} />
          <Text style={styles.heroTitle}>{t('news.pageTitle')}</Text>
        </View>
        {tab === 'friends' && leaderboard.length > 1 && (
          <View style={styles.leaderboardSection}>
            <Text style={styles.leaderboardTitle}>{t('news.leaderboardTitle')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.leaderboardRow}>
              {leaderboard.map((entry, i) => {
                const friend = friendById.get(entry.userId);
                const name = entry.userId === userId ? t('friends.isYou') : (friend?.displayName ?? '?');
                return (
                  <View key={entry.userId} style={styles.leaderboardCard}>
                    {i < 3 && <Text style={styles.medal}>{MEDALS[i]}</Text>}
                    <Avatar name={name} size={36} />
                    {entry.activeThisWeek && <View style={styles.activeDot} />}
                    <Text style={styles.leaderboardName} numberOfLines={1}>{name}</Text>
                    <Text style={styles.leaderboardCount}>{t('news.leaderboardDexCount', { n: entry.dexCount })}</Text>
                  </View>
                );
              })}
            </ScrollView>
          </View>
        )}
      </LinearGradient>

      <View style={styles.tabRow}>
        <Pressable onPress={() => setTab('friends')} style={[styles.tabBtn, tab === 'friends' && styles.tabBtnActive]}>
          <Text style={[styles.tabBtnText, tab === 'friends' && styles.tabBtnTextActive]}>{t('news.tabFriends')}</Text>
        </Pressable>
        <Pressable onPress={() => setTab('mine')} style={[styles.tabBtn, tab === 'mine' && styles.tabBtnActive]}>
          <Text style={[styles.tabBtnText, tab === 'mine' && styles.tabBtnTextActive]}>{t('news.tabMine')}</Text>
        </Pressable>
      </View>

      {tab === 'friends' ? (
        isLoading ? (
          <View style={styles.center}><ActivityIndicator /></View>
        ) : groups.length === 0 ? (
          <View style={styles.list}>
            <UpcomingSetsBanner sets={upcomingSets} />
            <View style={styles.center}>
              <EmptyState icon="sparkles-outline" hint={t('friends.newsEmpty')} />
            </View>
          </View>
        ) : (
          <FlatList
            data={groups}
            keyExtractor={g => g.items[0].id}
            contentContainerStyle={styles.list}
            ListHeaderComponent={<UpcomingSetsBanner sets={upcomingSets} />}
            renderItem={({ item: g }) =>
              g.items.length === 1 ? (
                <NewsRow
                  item={g.items[0]}
                  onOpenCard={setReveal}
                  from="/news"
                  onReact={(newsId, emoji) => react.mutate({ newsId, emoji })}
                  onComment={item => setCommentTarget(item.id)}
                />
              ) : (
                <NewsGroupRow group={g} onOpen={setReveal} from="/news" />
              )
            }
            onEndReachedThreshold={0.4}
            onEndReached={() => { if (hasNextPage && !isFetchingNextPage) fetchNextPage(); }}
            ListFooterComponent={isFetchingNextPage ? <ActivityIndicator style={{ marginTop: spacing.sm }} /> : undefined}
          />
        )
      ) : (
        mineLoading ? (
          <View style={styles.center}><ActivityIndicator /></View>
        ) : mine.length === 0 ? (
          <View style={styles.list}>
            <UpcomingSetsBanner sets={upcomingSets} />
            <View style={styles.center}>
              <EmptyState icon="albums-outline" hint={t('news.mineEmpty')} />
            </View>
          </View>
        ) : (
          <FlatList
            data={mine}
            keyExtractor={item => `${item.cardId}-${item.acquiredAt}`}
            contentContainerStyle={styles.list}
            ListHeaderComponent={<UpcomingSetsBanner sets={upcomingSets} />}
            renderItem={({ item }) => (
              <MyAdditionRow
                item={item}
                onPress={() => enterPokemonDetail(router, `/pokemon/${item.dexNum}`, '/news')}
              />
            )}
            onEndReachedThreshold={0.4}
            onEndReached={() => { if (hasNextMine && !isFetchingNextMine) fetchNextMine(); }}
            ListFooterComponent={isFetchingNextMine ? <ActivityIndicator style={{ marginTop: spacing.sm }} /> : undefined}
          />
        )
      )}

      <FriendCardReveal item={reveal} mode="history" onClose={() => setReveal(null)} />
      <NewsCommentSheet newsId={commentTarget} tint={CHASE_GOLD} onClose={() => setCommentTarget(null)} />
    </SafeAreaView>
  );
}
