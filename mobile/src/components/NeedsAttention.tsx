import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { messageFor } from '@/api/errors';
import { api, cachedFetch, cacheKeys } from '@/api/operations';
import type { SyncConflictOut } from '@/api/types';
import type { OutboxRow } from '@/database/repositories';
import { useUnsynced } from '@/hooks/useOperations';
import { dismissRecord, retryRecord } from '@/services/actions';
import { useSession } from '@/store/session';
import { colors, space } from '@/theme';
import { formatDateTime, formatRelative } from '@/utils/format';
import { AppText } from './AppText';
import { Button } from './Button';
import { Card } from './Card';
import { StatusPill } from './StatusPill';

type Props = { label: (row: OutboxRow) => string };

/** Records the server refused or that clashed with a change on the server, with what the worker can do. */
export function NeedsAttention({ label }: Props) {
  const userId = useSession((s) => s.userId);
  const rows = (useUnsynced().data ?? []).filter(
    (r) => r.sync_status === 'FAILED' || r.sync_status === 'CONFLICT_REQUIRES_REVIEW',
  );
  const hasConflicts = rows.some((r) => r.sync_status === 'CONFLICT_REQUIRES_REVIEW');
  const conflicts = useQuery({
    queryKey: ['ops', 'conflicts', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.myConflicts, api.myConflicts),
    enabled: !!userId && hasConflicts,
  });
  const byEvent = new Map((conflicts.data?.data ?? []).map((c) => [c.event_id, c]));
  const [busy, setBusy] = useState<string | null>(null);

  if (rows.length === 0) return null;

  const act = async (id: string, fn: (id: string) => Promise<void>) => {
    setBusy(id);
    try {
      await fn(id);
    } catch (e) {
      Alert.alert('Could not change this record', e instanceof Error ? e.message : messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const confirmRemove = (row: OutboxRow, conflict: SyncConflictOut | undefined) => {
    const message =
      row.sync_status === 'CONFLICT_REQUIRES_REVIEW'
        ? conflict
          ? 'Your change is kept on the server for your supervisor, so nothing is lost by removing it from this phone.'
          : 'The server may not have kept this change. If you remove it from this phone and it was not kept, it is lost. Tell your supervisor what you did.'
        : 'The server never accepted this record. If you remove it, it will not be sent. Tell your supervisor what it contained if it still matters.';
    Alert.alert('Remove from the upload queue?', message, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void act(row.id, dismissRecord) },
    ]);
  };

  return (
    <Card title={`Needs your attention (${rows.length})`}>
      {rows.map((r, i) => {
        const conflict = byEvent.get(r.id);
        const isConflict = r.sync_status === 'CONFLICT_REQUIRES_REVIEW';
        return (
          <View key={r.id} style={[styles.item, i < rows.length - 1 && styles.divider]}>
            <View style={styles.head}>
              <AppText variant="bodyStrong" style={styles.flex}>
                {label(r)}
              </AppText>
              <StatusPill label={isConflict ? 'Needs review' : 'Failed'} tone={isConflict ? 'warning' : 'danger'} />
            </View>
            <AppText variant="caption" muted>
              Recorded {formatDateTime(r.device_recorded_at)}
            </AppText>
            <AppText>{r.error_details ?? 'No reason was given.'}</AppText>
            {isConflict ? (
              conflict?.status === 'RESOLVED' ? (
                <AppText color={colors.success}>
                  {conflict.resolved_by} decided {formatRelative(conflict.resolved_at)}:{' '}
                  {conflict.resolution === 'APPLIED' ? 'carried out your change' : 'not applied'}. {conflict.resolution_note}
                </AppText>
              ) : conflict ? (
                <AppText variant="caption" muted>
                  Kept on the server. Waiting for your supervisor to decide.
                </AppText>
              ) : (
                <AppText variant="caption" muted>
                  {conflicts.data ? 'Not found among the changes kept on the server.' : 'The supervisor decision can be seen when the server is reachable.'}
                </AppText>
              )
            ) : (
              <Button
                label="Try again"
                variant="secondary"
                loading={busy === r.id}
                onPress={() => void act(r.id, retryRecord)}
              />
            )}
            <Button label="Remove from queue" variant="ghost" onPress={() => confirmRemove(r, conflict)} />
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  item: { gap: space.xs, paddingVertical: space.sm },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
});
