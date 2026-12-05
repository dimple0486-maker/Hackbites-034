import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ClipboardCheck, ClipboardList } from 'lucide-react-native';
import { useState } from 'react';

import { messageFor } from '@/api/errors';
import { AppText, Banner, Button, EmptyState, Screen } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { RecordCard } from '@/components/RecordCard';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { Segmented } from '@/components/Segmented';
import { WorkOrderCard } from '@/components/WorkOrderCard';
import type { OutboxRow } from '@/database/repositories';
import { effectiveInspectionStatus, INSPECTION_STATUS_VIEW, type InspectionGroup } from '@/domain/inspections';
import type { WorkOrderGroup } from '@/domain/workOrders';
import { isInFlight, useUnsynced, useWorkOrders } from '@/hooks/useOperations';
import { useInspections, useLocalInspections } from '@/hooks/useQuality';
import { colors } from '@/theme';
import { formatDateTime } from '@/utils/format';

type Kind = 'work' | 'inspections';

const WO_GROUPS: { value: WorkOrderGroup; label: string }[] = [
  { value: 'open', label: 'To do' },
  { value: 'review', label: 'In review' },
  { value: 'closed', label: 'Closed' },
];
const INSP_GROUPS: { value: InspectionGroup; label: string }[] = [
  { value: 'open', label: 'To do' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'closed', label: 'Closed' },
];

const WO_EMPTY: Record<WorkOrderGroup, { title: string; message: string }> = {
  open: { title: 'No open work orders', message: 'Work orders your supervisor assigns to you will appear here.' },
  review: { title: 'Nothing waiting for review', message: 'Work you submit for review is listed here until a supervisor decides.' },
  closed: { title: 'No closed work orders', message: 'Approved, completed and cancelled work orders are listed here.' },
};
const INSP_EMPTY: Record<InspectionGroup, { title: string; message: string }> = {
  open: { title: 'No inspections to do', message: 'Inspections assigned to you, and ones you start yourself, appear here.' },
  submitted: { title: 'Nothing waiting for review', message: 'Inspections you submit are listed here until a supervisor decides.' },
  closed: { title: 'No closed inspections', message: 'Accepted and cancelled inspections are listed here.' },
};

export default function TasksScreen() {
  const [kind, setKind] = useState<Kind>('work');
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.allSettled([
      qc.invalidateQueries({ queryKey: ['ops'] }),
      qc.invalidateQueries({ queryKey: ['local'] }),
    ]);
    setRefreshing(false);
  };
  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <AppHeader title="My Tasks" />
      <Segmented<Kind>
        value={kind}
        onChange={setKind}
        options={[{ value: 'work', label: 'Work orders' }, { value: 'inspections', label: 'Inspections' }]}
      />
      {kind === 'work' ? <WorkOrders /> : <Inspections />}
    </Screen>
  );
}

function NotDownloaded({ error }: { error: unknown }) {
  return (
    <Banner tone="warning" icon="offline" title="Not downloaded yet"
      message={`${messageFor(error)} This list has not been saved on this device before, so there is nothing to show offline.`} />
  );
}

function WorkOrders() {
  const router = useRouter();
  const [group, setGroup] = useState<WorkOrderGroup>('open');
  const list = useWorkOrders(group);
  const unsynced = useUnsynced();

  return (
    <>
      <Segmented value={group} options={WO_GROUPS} onChange={setGroup} />
      {list.isLoading ? (
        <AppText muted>Loading work orders…</AppText>
      ) : !list.data ? (
        <NotDownloaded error={list.error} />
      ) : (
        <>
          <SavedCopyNote fromCache={list.data.fromCache} fetchedAt={list.data.fetchedAt} />
          {list.data.data.length === 0 ? (
            <EmptyState icon={<ClipboardList color={colors.textMuted} size={28} />} {...WO_EMPTY[group]} />
          ) : (
            list.data.data.map((wo) => (
              <WorkOrderCard key={wo.id} wo={wo} unsynced={unsynced.data ?? []}
                onPress={() => router.push({ pathname: '/work-order/[id]', params: { id: wo.id } })} />
            ))
          )}
        </>
      )}
    </>
  );
}

function Inspections() {
  const router = useRouter();
  const [group, setGroup] = useState<InspectionGroup>('open');
  const list = useInspections(group);
  const unsynced = useUnsynced();
  const local = useLocalInspections();
  const rows = unsynced.data ?? [];
  const rowsFor = (id: string): OutboxRow[] => rows.filter((r) => r.entity_id === id && r.event_type.startsWith('INSPECTION_'));
  const open = (id: string) => router.push({ pathname: '/inspection/[id]', params: { id } });

  const serverIds = new Set((list.data?.data ?? []).map((i) => i.id));
  const localShown = group === 'open' ? local.filter((l) => !serverIds.has(l.id)) : [];

  return (
    <>
      <Segmented value={group} options={INSP_GROUPS} onChange={setGroup} />
      <Button label="Start an inspection" variant="secondary" onPress={() => router.push('/inspection/new')} />
      {localShown.map((l) => (
        <RecordCard key={l.id} eyebrow="Not yet numbered" title={l.data.template.name}
          lines={[l.data.site.name, l.data.zone?.name, `Started ${formatDateTime(l.createdAt)}`]}
          status={{ label: 'Started on this device', tone: 'warning' }} rows={rowsFor(l.id)} onPress={() => open(l.id)} />
      ))}
      {list.isLoading ? (
        <AppText muted>Loading inspections…</AppText>
      ) : !list.data ? (
        localShown.length ? null : <NotDownloaded error={list.error} />
      ) : (
        <>
          <SavedCopyNote fromCache={list.data.fromCache} fetchedAt={list.data.fetchedAt} />
          {list.data.data.length === 0 && localShown.length === 0 ? (
            <EmptyState icon={<ClipboardCheck color={colors.textMuted} size={28} />} {...INSP_EMPTY[group]} />
          ) : (
            list.data.data.map((i) => {
              const mine = rowsFor(i.id);
              const status = effectiveInspectionStatus(
                i.status,
                mine.filter(isInFlight).map((r) => r.event_type as 'INSPECTION_SAVED' | 'INSPECTION_COMPLETED'),
              );
              return (
                <RecordCard key={i.id} eyebrow={i.number} title={i.template.name}
                  lines={[
                    [i.site.name, i.zone?.name].filter(Boolean).join(' · '),
                    `${i.answered_count} of ${i.item_count} answered (as last confirmed by the server)`,
                    i.due_at ? `Due ${formatDateTime(i.due_at)}` : null,
                  ]}
                  status={INSPECTION_STATUS_VIEW[status]} rows={mine} onPress={() => open(i.id)} />
              );
            })
          )}
        </>
      )}
    </>
  );
}
