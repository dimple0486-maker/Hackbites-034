import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { colors, space, touchTarget } from '@/theme';
import { initials } from '@/utils/format';
import { AppText } from './AppText';
import { ConnectionPill } from './ConnectionPill';
import { NotificationBell } from './NotificationBell';

/** Header for the main tabs: title, connection status, and the way into profile and settings. */
export function AppHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  const router = useRouter();
  const { profile } = useWorkerProfile();
  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <AppText variant="title" accessibilityRole="header" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText muted numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
        <View style={styles.pill}>
          <ConnectionPill />
        </View>
      </View>
      <NotificationBell />
      <Pressable
        onPress={() => router.push('/profile')}
        accessibilityRole="button"
        accessibilityLabel="Open your profile and settings"
        style={({ pressed }) => [styles.avatar, pressed && { backgroundColor: colors.surfaceRaised }]}
      >
        <AppText variant="bodyStrong" color={colors.primary}>
          {profile ? initials(profile.full_name) : '…'}
        </AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  text: { flex: 1, gap: 2 },
  pill: { marginTop: space.sm },
  avatar: {
    width: touchTarget,
    height: touchTarget,
    borderRadius: touchTarget / 2,
    backgroundColor: colors.infoBg,
    borderWidth: 1.5,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
