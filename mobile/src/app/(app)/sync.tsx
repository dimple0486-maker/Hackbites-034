import { CircleCheck } from 'lucide-react-native';
import { useState } from 'react';

import { AppText, Button, Card, EmptyState, InfoRow, Screen, StatusPill } from '@/components';
import { serverStatusText } from '@/components/ConnectionPill';
import type { SyncStatus } from '@/database/repositories';
import { useLocalStatus } from '@/hooks/useLocalStatus';
import { checkServer, networkLabel, useConnectivity } from '@/services/connectivity';
import { colors } from '@/theme';
import { formatDateTime, formatRelative } from '@/utils/format';

const ROWS: { status: SyncStatus; label: string; detail: string }[] = [
  { status: 'PENDING', label: 'Waiting to upload', detail: 'Saved on this device, not yet sent.' },
  { status: 'UPLOADING', label: 'Uploading', detail: 'Being sent now.' },
  { status: 'RETRY_REQUIRED', label: 'Will retry', detail: 'A temporary problem; the app will try again.' },
  { status: 'FAILED', label: 'Failed', detail: 'The server could not accept these. They are kept.' },
  { status: 'CONFLICT_REQUIRES_REVIEW', label: 'Needs review', detail: 'Changed on the server meanwhile; a supervisor must decide.' },
  { status: 'SYNCED', label: 'Confirmed by server', detail: 'Received and confirmed.' },
];

export default function SyncCentreScreen() {
  const conn = useConnectivity();
  const local = useLocalStatus();
  const [checking, setChecking] = useState(false);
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
      </Card>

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
          ROWS.map((r, i) => (
            <InfoRow
              key={r.status}
              label={r.label}
              value={String(local.counts?.[r.status] ?? 0)}
              detail={r.detail}
              last={i === ROWS.length - 1}
            />
          ))
        )}
      </Card>
    </Screen>
  );
}
