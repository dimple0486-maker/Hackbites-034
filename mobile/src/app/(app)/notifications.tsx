import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { BellOff } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { messageFor } from '@/api/errors';
import { api } from '@/api/operations';
import type { NotificationOut } from '@/api/types';
import { AppText, Banner, Button, EmptyState, Screen } from '@/components';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { useNotifications } from '@/hooks/useOperations';
import { colors, radius, space } from '@/theme';
import { formatRelative } from '@/utils/format';

export default function NotificationsScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const query = useNotifications();
  const [refreshing, setRefreshing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ['ops', 'notifications'] });

  const onRefresh = async () => {
    setRefreshing(true);
    await query.refetch();
    setRefreshing(false);
  };

  // Marking as read needs the server; offline the notification simply stays unread.
  const open = async (n: NotificationOut) => {
    if (!n.read_at) void api.markNotificationRead(n.id).then(refresh, () => undefined);
    if (n.entity_type === 'work_order' && n.entity_id) {
      router.push({ pathname: '/work-order/[id]', params: { id: n.entity_id } });
    } else if (n.entity_type === 'inspection' && n.entity_id) {
      router.push({ pathname: '/inspection/[id]', params: { id: n.entity_id } });
    } else if (n.entity_type === 'defect' && n.entity_id) {
      router.push({ pathname: '/defect/[id]', params: { id: n.entity_id } });
    } else if (n.entity_type === 'site') {
      router.push('/navigate'); // e.g. a path at the site was reported blocked
    } else if (n.entity_type === 'shift_assignment') {
      router.push('/');
    }
  };

  const readAll = async () => {
    setProblem(null);
    try {
      await api.markAllNotificationsRead();
      await refresh();
    } catch (e) {
      setProblem(messageFor(e));
    }
  };

  const page = query.data?.data;

  return (
    <Screen edges={['bottom']} onRefresh={onRefresh} refreshing={refreshing}>
      {query.isLoading ? (
        <AppText muted>Loading notifications…</AppText>
      ) : !query.data ? (
        <Banner
          tone="warning"
          icon="offline"
          title="Not downloaded yet"
          message={`${messageFor(query.error)} Notifications have not been saved on this device before.`}
        />
      ) : (
        <>
          <SavedCopyNote fromCache={query.data.fromCache} fetchedAt={query.data.fetchedAt} />
          {problem ? <Banner tone="warning" icon="offline" message={problem} /> : null}
          {page && page.unread_count > 0 ? (
            <Button label={`Mark all ${page.unread_count} as read`} variant="secondary" onPress={() => void readAll()} />
          ) : null}
          {page && page.data.length === 0 ? (
            <EmptyState
              icon={<BellOff color={colors.textMuted} size={28} />}
              title="No notifications"
              message="You will be notified here when work or inspections are assigned to you or reviewed, when your defect reports are followed up, when shifts are planned for you, and when a path at your site is reported blocked."
            />
          ) : (
            page?.data.map((n) => (
              <Pressable
                key={n.id}
                onPress={() => void open(n)}
                accessibilityRole="button"
                accessibilityLabel={`${n.read_at ? '' : 'Unread. '}${n.title}. ${n.body}`}
                style={({ pressed }) => [styles.item, !n.read_at && styles.unread, pressed && { backgroundColor: colors.surfaceRaised }]}
              >
                <View style={styles.row}>
                  {!n.read_at ? <View style={styles.dot} /> : null}
                  <AppText variant="bodyStrong" style={styles.flex}>
                    {n.title}
                  </AppText>
                </View>
                <AppText muted>{n.body}</AppText>
                <AppText variant="caption" muted>
                  {formatRelative(n.created_at)}
                </AppText>
              </Pressable>
            ))
          )}
          <AppText variant="caption" muted>
            Notifications are checked while the app is open. Alerts when the app is closed are not available in this version.
          </AppText>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.xs,
  },
  unread: { borderColor: colors.primary },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  flex: { flex: 1 },
});
