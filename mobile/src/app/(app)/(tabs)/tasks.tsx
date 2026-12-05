import { useRouter } from 'expo-router';
import { ClipboardList } from 'lucide-react-native';
import { useState } from 'react';

import { messageFor } from '@/api/errors';
import { AppText, Banner, EmptyState, Screen } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { Segmented } from '@/components/Segmented';
import { WorkOrderCard } from '@/components/WorkOrderCard';
import type { WorkOrderGroup } from '@/domain/workOrders';
import { useUnsynced, useWorkOrders } from '@/hooks/useOperations';
import { colors } from '@/theme';

const GROUPS: { value: WorkOrderGroup; label: string }[] = [
  { value: 'open', label: 'To do' },
  { value: 'review', label: 'In review' },
  { value: 'closed', label: 'Closed' },
];

const EMPTY: Record<WorkOrderGroup, { title: string; message: string }> = {
  open: { title: 'No open work orders', message: 'Work orders your supervisor assigns to you will appear here.' },
  review: { title: 'Nothing waiting for review', message: 'Work you submit for review is listed here until a supervisor decides.' },
  closed: { title: 'No closed work orders', message: 'Approved, completed and cancelled work orders are listed here.' },
};

export default function TasksScreen() {
  const router = useRouter();
  const [group, setGroup] = useState<WorkOrderGroup>('open');
  const list = useWorkOrders(group);
  const unsynced = useUnsynced();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.allSettled([list.refetch(), unsynced.refetch()]);
    setRefreshing(false);
  };

  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <AppHeader title="My Tasks" />
      <Segmented value={group} options={GROUPS} onChange={setGroup} />

      {list.isLoading ? (
        <AppText muted>Loading work orders…</AppText>
      ) : list.isError ? (
        <Banner
          tone="warning"
          icon="offline"
          title="Not downloaded yet"
          message={`${messageFor(list.error)} This list has not been saved on this device before, so there is nothing to show offline.`}
        />
      ) : list.data && list.data.data.length === 0 ? (
        <>
          <SavedCopyNote fromCache={list.data.fromCache} fetchedAt={list.data.fetchedAt} />
          <EmptyState icon={<ClipboardList color={colors.textMuted} size={28} />} {...EMPTY[group]} />
        </>
      ) : list.data ? (
        <>
          <SavedCopyNote fromCache={list.data.fromCache} fetchedAt={list.data.fetchedAt} />
          {list.data.data.map((wo) => (
            <WorkOrderCard
              key={wo.id}
              wo={wo}
              unsynced={unsynced.data ?? []}
              onPress={() => router.push({ pathname: '/work-order/[id]', params: { id: wo.id } })}
            />
          ))}
        </>
      ) : null}
    </Screen>
  );
}
