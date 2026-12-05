import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable } from 'react-native';

import { CONNECTIVITY_MESSAGE } from '@/api/errors';
import { AppText, Banner, Button, Card, InfoRow, Screen, StatusPill } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { serverStatusText } from '@/components/ConnectionPill';
import { ShiftPanel } from '@/components/ShiftPanel';
import { WorkOrderCard } from '@/components/WorkOrderCard';
import { useLocalStatus } from '@/hooks/useLocalStatus';
import { useCurrentShift, useUnsynced, useWorkOrders } from '@/hooks/useOperations';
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
  const workOrders = useWorkOrders('open');
  const unsynced = useUnsynced();
  const shift = useCurrentShift();
  const openCount = workOrders.data?.data.length ?? 0;
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.allSettled([checkServer(), refetch(), local.refetch(), workOrders.refetch(), shift.refetch()]);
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

      <ShiftPanel />

      <Card
        title="Today's work"
        right={openCount ? <StatusPill label={`${openCount} open`} tone="info" /> : undefined}
      >
        {workOrders.isLoading ? (
          <AppText muted>Loading your work orders…</AppText>
        ) : !workOrders.data ? (
          <AppText muted>
            Your work orders have not been downloaded to this device yet. They load when the server can be reached.
          </AppText>
        ) : openCount === 0 ? (
          <AppText muted>No open work orders are assigned to you.</AppText>
        ) : (
          workOrders.data.data.slice(0, 3).map((wo) => (
            <WorkOrderCard
              key={wo.id}
              wo={wo}
              unsynced={unsynced.data ?? []}
              onPress={() => router.push({ pathname: '/work-order/[id]', params: { id: wo.id } })}
            />
          ))
        )}
        {workOrders.data?.fromCache ? (
          <AppText variant="caption" muted>
            Saved copy from {formatRelative(workOrders.data.fetchedAt)}.
          </AppText>
        ) : null}
        {openCount > 0 ? <Button label="See all my tasks" variant="ghost" onPress={() => router.push('/tasks')} /> : null}
      </Card>

      {profile?.role === 'ORG_ADMIN' ? (
        <Card title="People">
          <AppText muted>Add a worker, supervisor or safety officer to your organisation.</AppText>
          <Button label="Add a person" variant="secondary" onPress={() => router.push('/add-worker')} />
        </Card>
      ) : null}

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
