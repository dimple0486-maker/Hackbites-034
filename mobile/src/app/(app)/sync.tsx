import { CircleCheck } from 'lucide-react-native';
import { useState } from 'react';

import { AppText, Button, Card, EmptyState, InfoRow, Screen, StatusPill } from '@/components';
import { serverStatusText } from '@/components/ConnectionPill';
import { NeedsAttention } from '@/components/NeedsAttention';
import type { SyncStatus } from '@/database/repositories';
import { useLocalStatus } from '@/hooks/useLocalStatus';
import { useRecentRecords } from '@/hooks/useOperations';
import { SHIFT_EVENT_LABELS } from '@/domain/shifts';
import { ACTION_LABELS, type WorkerAction } from '@/domain/workOrders';
import { checkServer, networkLabel, useConnectivity } from '@/services/connectivity';
import { syncNow, useSyncState } from '@/services/synchronization/syncEngine';
import { colors } from '@/theme';
import { formatDateTime, formatRelative } from '@/utils/format';

const ROWS: { status: SyncStatus; label: string; detail: string }[] = [
  { status: 'PENDING', label: 'Waiting to upload', detail: 'Saved on this device, not yet sent.' },
  { status: 'UPLOADING', label: 'Uploading', detail: 'Being sent now.' },
  { status: 'RETRY_REQUIRED', label: 'Will retry', detail: 'A temporary problem; the app will try again.' },
  { status: 'FAILED', label: 'Failed', detail: 'The server could not accept these. They are kept.' },
  { status: 'CONFLICT_REQUIRES_REVIEW', label: 'Needs review', detail: 'Changed on the server meanwhile; a supervisor must decide.' },
  { status: 'SYNCED', label: 'Confirmed by server', detail: 'Received and confirmed. Removed from this phone after 30 days.' },
  { status: 'DISMISSED', label: 'Removed by you', detail: 'Taken out of the queue at your request; not sent.' },
];

export default function SyncCentreScreen() {
  const conn = useConnectivity();
  const local = useLocalStatus();
  const [checking, setChecking] = useState(false);
  const recent = useRecentRecords(30);
  const sync = useSyncState();
  const server = serverStatusText(conn.server);
  const total = local.counts ? Object.values(local.counts).reduce((a, b) => a + b, 0) : 0;

  const check = async () => {
    setChecking(true);
    await Promise.allSettled([checkServer(), local.refetch()]);
    setChecking(false);
  };

  return (
    <Screen edges={['bottom']}>
      <Card title="Connection">
        <InfoRow label="Network" value={networkLabel(conn.networkConnected, conn.networkType)} />
        <InfoRow
          label="Operations server"
          value={server.label}
          right={<StatusPill label={server.label} tone={server.tone} />}
          detail={conn.serverCheckedAt ? `Checked ${formatRelative(conn.serverCheckedAt)}` : null}
        />
        <InfoRow
          label="Last successful sync"
          value={local.lastSuccessfulSyncAt ? formatDateTime(local.lastSuccessfulSyncAt) : 'Never'}
          last
        />
        <Button label="Check connection now" variant="secondary" onPress={() => void check()} loading={checking} />
        <Button
          label="Sync now"
          onPress={() => void checkServer().then(() => syncNow())}
          loading={sync.running}
          disabled={!local.unsynced}
        />
        {sync.lastRunAt ? (
          <AppText variant="caption" muted>
            Last attempt {formatRelative(sync.lastRunAt)}
            {sync.lastProblem ? `: ${sync.lastProblem}` : '.'}
          </AppText>
        ) : null}
      </Card>

      <NeedsAttention label={(r) => recordLabel(r.event_type, r.payload)} />

      <Card title="Records on this device">
        {local.storageError ? (
          <AppText color={colors.danger}>Offline storage could not be opened on this device.</AppText>
        ) : total === 0 ? (
          <EmptyState
            icon={<CircleCheck color={colors.success} size={28} />}
            title="Nothing waiting to sync"
            message="No records have been created on this device. Records you create offline will appear here until the server confirms them."
          />
        ) : (
          <>
            {ROWS.map((r, i) => (
              <InfoRow
                key={r.status}
                label={r.label}
                value={String(local.counts?.[r.status] ?? 0)}
                detail={r.detail}
                last={i === ROWS.length - 1}
              />
            ))}
            <AppText variant="caption" muted>
              While the app is open it retries automatically, waiting longer after each failure. Android does not let it
              upload reliably while closed, so open the app when you are back in coverage.
            </AppText>
          </>
        )}
      </Card>

      {recent.data && recent.data.length > 0 ? (
        <Card title="Latest records">
          {recent.data.map((r, i) => {
            const row = ROWS.find((x) => x.status === r.sync_status);
            return (
              <InfoRow
                key={r.id}
                label={recordLabel(r.event_type, r.payload)}
                value={row?.label ?? r.sync_status}
                detail={[
                  `Recorded ${formatDateTime(r.device_recorded_at)}`,
                  r.server_acknowledged_at ? `confirmed ${formatDateTime(r.server_acknowledged_at)}` : null,
                  r.retry_count > 0 && r.sync_status !== 'SYNCED' ? `${r.retry_count} upload attempts` : null,
                  r.error_details && r.sync_status !== 'SYNCED' ? r.error_details : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                last={i === recent.data.length - 1}
              />
            );
          })}
        </Card>
      ) : null}
    </Screen>
  );
}

function recordLabel(eventType: string, payload: string): string {
  if (eventType.startsWith('SHIFT_')) return `Shift ${SHIFT_EVENT_LABELS[eventType]?.toLowerCase() ?? eventType}`;
  if (eventType.startsWith('WORK_ORDER_')) {
    try {
      const a = (JSON.parse(payload) as { action: WorkerAction }).action;
      return `Work order: ${ACTION_LABELS[a]?.toLowerCase() ?? a}`;
    } catch {
      return 'Work order update';
    }
  }
  const OTHER: Record<string, string> = {
    FILE_UPLOADED: 'Photo',
    INSPECTION_STARTED: 'Inspection started',
    INSPECTION_SAVED: 'Inspection progress',
    INSPECTION_COMPLETED: 'Inspection submitted',
    DEFECT_REPORTED: 'Defect report',
    CHECKPOINT_SCANNED: 'Checkpoint scan',
  };
  return OTHER[eventType] ?? eventType;
}
