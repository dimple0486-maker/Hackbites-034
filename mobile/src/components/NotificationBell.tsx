import { useRouter } from 'expo-router';
import { Bell } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { useNotifications } from '@/hooks/useOperations';
import { colors, touchTarget } from '@/theme';
import { AppText } from './AppText';

export function NotificationBell() {
  const router = useRouter();
  const { data } = useNotifications();
  const unread = data?.data.unread_count ?? 0;
  const label =
    unread > 0 ? `Notifications, ${unread} unread` : data ? 'Notifications, none unread' : 'Notifications';
  return (
    <Pressable
      onPress={() => router.push('/notifications')}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: colors.surfaceRaised }]}
    >
      <Bell color={colors.text} size={24} />
      {unread > 0 ? (
        <View style={styles.badge}>
          <AppText variant="caption" color="#FFFFFF" style={styles.badgeText}>
            {unread > 99 ? '99+' : String(unread)}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: touchTarget / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 2,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 5,
    backgroundColor: colors.dangerSolid,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontWeight: '700', lineHeight: 16 },
});
