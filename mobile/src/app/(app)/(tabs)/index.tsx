import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable } from 'react-native';

import { CONNECTIVITY_MESSAGE } from '@/api/errors';
import { AppText, Banner, Card, InfoRow, Screen, StatusPill } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { serverStatusText } from '@/components/ConnectionPill';
import { NotInThisVersion } from '@/components/NotInThisVersion';
import { useLocalStatus } from '@/hooks/useLocalStatus';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { appVersion } from '@/services/device';
import { checkServer, networkLabel, useConnectivity } from '@/services/connectivity';
import { useSession } from '@/store/session';
import { colors } from '@/theme';
import { firstName, formatDateTime, formatRelative, roleLabel } from '@/utils/format';

export default function HomeScreen() {
  const router = useRouter();
  const { profile, updatedAt, refetch } = useWorkerProfile();
  const verifiedOnline = useSession((s) => s.verifiedOnline);
  const conn = useConnectivity();
  const local = useLocalStatus();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.allSettled([checkServer(), refetch(), local.refetch()]);
    setRefreshing(false);
  };

  const primarySite = profile?.sites.find((s) => s.is_primary) ?? profile?.sites[0] ?? null;
  const otherSites = profile ? profile.sites.length - (primarySite ? 1 : 0) : 0;
  const serverView = serverStatusText(conn.server);
  const offline = conn.networkConnected === false || conn.server === 'unreachable';

  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <AppHeader
        title={profile ? `Welcome back, ${firstName(profile.full_name)}` : 'Welcome back'}
        subtitle={profile ? `${profile.employee_id} · ${roleLabel(profile.role)}` : undefined}
      />

      {offline ? <Banner tone="warning" icon="offline" title="Working offline" message={CONNECTIVITY_MESSAGE} /> : null}
      {!verifiedOnline && !offline ? (
        <Banner tone="info" message="Opened from the session saved on this device. Reconnecting to the server…" />
      ) : null}

      <Card title="Your assignment">
        {profile ? (
          <>
            <InfoRow
              label="Assigned site"
              value={primarySite ? `${primarySite.name} (${primarySite.code})` : 'No site assigned'}
              detail={otherSites > 0 ? `+${otherSites} more site${otherSites > 1 ? 's' : ''} — see Profile` : null}
            />
            <InfoRow label="Department" value={profile.department?.name ?? null} />
            <InfoRow label="Team" value={profile.team?.name ?? null} />
            <InfoRow
              label="Supervisor"
              value={profile.supervisor ? `${profile.supervisor.full_name} (${profile.supervisor.employee_id})` : null}
              last
            />
            <AppText variant="caption" muted>
              Profile last received from the server {formatRelative(updatedAt)}.
            </AppText>
          </>
        ) : (
          <AppText muted>Your profile has not been received from the server yet.</AppText>
        )}
      </Card>

      <Card title="Shift">
        <NotInThisVersion
          feature="Shift check-in"
          meanwhile="Record your attendance using your site's existing process."
        />
      </Card>

      <Card title="Today's work">
        <NotInThisVersion
          feature="Work orders"
          meanwhile="Work orders assigned by your supervisor will appear here once this feature is released."
        />
      </Card>

      <Card title="Device and connection">
        <InfoRow label="Network" value={networkLabel(conn.networkConnected, conn.networkType)} />
        <InfoRow
          label="Operations server"
          value={serverView.label}
          detail={conn.serverReachedAt ? `Last reached ${formatRelative(conn.serverReachedAt)}` : 'Not reached since the app opened'}
          right={<StatusPill label={serverView.label} tone={serverView.tone} />}
        />
        <InfoRow
          label="Offline storage"
          value={local.storageError ? 'Unavailable' : local.storageReady ? 'Ready' : 'Opening…'}
        />
        <Pressable
          onPress={() => router.push('/sync')}
          accessibilityRole="button"
          accessibilityLabel={`Waiting to sync: ${local.unsynced ?? 'unknown'}. Open the sync centre.`}
        >
          <InfoRow
            label="Waiting to sync"
            value={local.unsynced === null ? '—' : local.unsynced === 0 ? 'Nothing waiting' : `${local.unsynced} records`}
            detail={`Last successful sync: ${local.lastSuccessfulSyncAt ? formatDateTime(local.lastSuccessfulSyncAt) : 'never'}`}
            right={<ChevronRight color={colors.textMuted} size={22} />}
          />
        </Pressable>
        <InfoRow label="App version" value={appVersion} last />
      </Card>
    </Screen>
  );
}
