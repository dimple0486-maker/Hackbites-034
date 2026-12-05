import { useRouter } from 'expo-router';
import { Settings } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card, EmptyState, InfoRow, Screen, StatusPill } from '@/components';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { colors, space, touchTarget } from '@/theme';
import { formatRelative, initials, roleLabel } from '@/utils/format';

export default function ProfileScreen() {
  const router = useRouter();
  const { profile, updatedAt, refetch, isRefetching } = useWorkerProfile();

  if (!profile) {
    return (
      <Screen edges={['bottom']}>
        <EmptyState
          title="Profile not available"
          message="Your profile has not been received from the operations server on this device yet."
          action={<Button label="Try again" onPress={() => void refetch()} variant="secondary" />}
        />
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']} onRefresh={() => void refetch()} refreshing={isRefetching}>
      <View style={styles.identity}>
        <View style={styles.avatar}>
          <AppText variant="title" color={colors.primary}>
            {initials(profile.full_name)}
          </AppText>
        </View>
        <View style={styles.identityText}>
          <AppText variant="title">{profile.full_name}</AppText>
          <AppText muted>
            {profile.employee_id}
            {profile.job_title ? ` · ${profile.job_title}` : ''}
          </AppText>
          <View style={styles.pills}>
            <StatusPill label={roleLabel(profile.role)} tone="info" />
            <StatusPill
              label={profile.status === 'ACTIVE' ? 'Active' : profile.status}
              tone={profile.status === 'ACTIVE' ? 'success' : 'warning'}
            />
          </View>
        </View>
      </View>

      <Card title="Organisation">
        <InfoRow label="Organisation" value={`${profile.organisation.name} (${profile.organisation.code})`} />
        <InfoRow label="Department" value={profile.department?.name ?? null} />
        <InfoRow label="Team" value={profile.team?.name ?? null} />
        <InfoRow
          label="Supervisor"
          value={profile.supervisor ? `${profile.supervisor.full_name} (${profile.supervisor.employee_id})` : null}
          last
        />
      </Card>

      <Card title="Assigned sites">
        {profile.sites.length === 0 ? (
          <AppText muted>No site has been assigned to your account.</AppText>
        ) : (
          profile.sites.map((s, i) => (
            <InfoRow
              key={s.id}
              label={s.is_primary ? 'Primary site' : 'Site'}
              value={`${s.name} (${s.code})`}
              detail={`Time zone: ${s.timezone}`}
              last={i === profile.sites.length - 1}
            />
          ))
        )}
      </Card>

      <Card title="Authorised work zones">
        {profile.zones.length === 0 ? (
          <AppText muted>No work zones have been authorised for your account.</AppText>
        ) : (
          profile.zones.map((z, i) => {
            const site = profile.sites.find((s) => s.id === z.site_id);
            return (
              <InfoRow
                key={z.id}
                label={site ? site.name : 'Zone'}
                value={`${z.name} (${z.code})`}
                right={z.is_restricted ? <StatusPill label="Restricted" tone="warning" /> : null}
                last={i === profile.zones.length - 1}
              />
            );
          })
        )}
      </Card>

      <AppText variant="caption" muted>
        These details are managed by your organisation and cannot be changed in the app. If anything is
        wrong, tell your supervisor or administrator. Last received from the server {formatRelative(updatedAt)}.
      </AppText>

      <Button
        label="Settings"
        variant="secondary"
        icon={<Settings color={colors.text} size={20} />}
        onPress={() => router.push('/settings')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', gap: space.lg, alignItems: 'center' },
  avatar: {
    width: touchTarget + 20,
    height: touchTarget + 20,
    borderRadius: (touchTarget + 20) / 2,
    backgroundColor: colors.infoBg,
    borderWidth: 2,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identityText: { flex: 1, gap: 2 },
  pills: { flexDirection: 'row', gap: space.sm, marginTop: space.sm, flexWrap: 'wrap' },
});
