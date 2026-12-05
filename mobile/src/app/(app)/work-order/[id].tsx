import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ShieldAlert } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { ApiError, messageFor } from '@/api/errors';
import type { WorkOrderDetailOut } from '@/api/types';
import { AppText, Banner, Button, Card, InfoRow, Screen, StatusPill, TextField } from '@/components';
import { CheckRow } from '@/components/CheckRow';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { SyncChip } from '@/components/SyncChip';
import type { OutboxRow } from '@/database/repositories';
import {
  ACTION_LABELS,
  ACTION_PAST,
  availableActions,
  effectiveStatus,
  isOverdue,
  NOTE_REQUIRED,
  PRIORITY_VIEW,
  STATUS_VIEW,
  type QueuedAction,
  type WorkerAction,
} from '@/domain/workOrders';
import { isInFlight, isProblem, queuedActionsFor, useUnsynced, useWorkOrder } from '@/hooks/useOperations';
import { recordWorkOrderAction } from '@/services/actions';
import { colors, space } from '@/theme';
import { formatDateTime } from '@/utils/format';

const SYNC_LABEL: Record<string, string> = {
  PENDING: 'Saved on this device, waiting to upload',
  UPLOADING: 'Uploading',
  RETRY_REQUIRED: 'Saved on this device, waiting for connection',
  FAILED: 'Not accepted by the server',
  CONFLICT_REQUIRES_REVIEW: 'Conflicts with a change made on the server',
};

export default function WorkOrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const query = useWorkOrder(id);
  const unsynced = useUnsynced();
  const [pending, setPending] = useState<WorkerAction | null>(null);
  const [note, setNote] = useState('');
  const [safetyOk, setSafetyOk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.allSettled([query.refetch(), unsynced.refetch()]);
    setRefreshing(false);
  };

  if (query.isLoading) {
    return (
      <Screen edges={['bottom']}>
        <AppText muted>Loading work order…</AppText>
      </Screen>
    );
  }
  if (!query.data) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
      <Screen edges={['bottom']}>
        <Banner
          tone={notFound ? 'danger' : 'warning'}
          icon={notFound ? 'error' : 'offline'}
          title={notFound ? 'Work order not available' : 'Not downloaded yet'}
          message={
            notFound
              ? 'This work order does not exist or is no longer assigned to you.'
              : `${messageFor(query.error)} This work order has not been saved on this device before.`
          }
        />
        <Button label="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    );
  }

  const { data: wo, fromCache, fetchedAt, partial } = query.data;
  const rows = (unsynced.data ?? []).filter((r) => r.entity_id === wo.id);
  const status = effectiveStatus(wo.status, queuedActionsFor(rows, wo.id));
  const s = STATUS_VIEW[status];
  const p = PRIORITY_VIEW[wo.priority];
  const overdue = isOverdue(wo.due_at, status);
  const actions = availableActions(status);
  const problems = rows.filter(isProblem);
  const review = wo.latest_review;
  const events = 'events' in wo ? (wo as WorkOrderDetailOut).events : null;

  const choose = (a: WorkerAction) => {
    setPending(a);
    setNote('');
    setSafetyOk(false);
  };

  const needsNote = pending ? NOTE_REQUIRED.has(pending) : false;
  const needsSafety = pending === 'start' && !!wo.safety_instructions;
  const canSave = !!pending && (!needsNote || note.trim().length > 0) && (!needsSafety || safetyOk);

  const save = async () => {
    if (!pending) return;
    setSaving(true);
    try {
      await recordWorkOrderAction({
        workOrderId: wo.id,
        siteId: wo.site.id,
        action: pending,
        baseVersion: wo.version,
        note,
        safetyInstructionsAcknowledged: pending === 'start' ? safetyOk : false,
      });
      setPending(null);
      setNote('');
    } catch (e) {
      Alert.alert('Could not save', !(e instanceof ApiError) && e instanceof Error ? e.message : messageFor(e));
    } finally {
      setSaving(false);
    }
  };

  const confirmSave = () => {
    if (pending === 'submit') {
      Alert.alert('Submit for review?', 'Your supervisor will review the work. You cannot change it while it is in review.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Submit', onPress: () => void save() },
      ]);
    } else void save();
  };

  return (
    <Screen edges={['bottom']} onRefresh={onRefresh} refreshing={refreshing}>
      <Stack.Screen options={{ title: wo.number }} />

      <View style={styles.gap}>
        <View style={styles.pills}>
          <StatusPill label={s.label} tone={s.tone} />
          <StatusPill label={`${p.label} priority`} tone={p.tone} />
        </View>
        <AppText variant="title">{wo.title}</AppText>
        <SyncChip rows={rows} />
      </View>

      <SavedCopyNote fromCache={fromCache} fetchedAt={fetchedAt} />
      {partial ? (
        <Banner
          tone="info"
          message="Only the summary of this work order is saved on this device. Its history and supervisor feedback load when the server can be reached."
        />
      ) : null}

      {problems.map((r) => (
        <Banner
          key={r.id}
          tone="danger"
          icon="error"
          title={SYNC_LABEL[r.sync_status]}
          message={`${actionOf(r)} recorded ${formatDateTime(r.device_recorded_at)}: ${r.error_details ?? 'No reason given.'}`}
        />
      ))}

      {review?.note && (status === 'REJECTED' || review.action === 'reject') ? (
        <Banner
          tone={status === 'REJECTED' ? 'danger' : 'info'}
          icon="warning"
          title={`Supervisor feedback from ${review.actor.full_name}`}
          message={review.note}
        />
      ) : null}

      {wo.safety_instructions ? (
        <Card title="Safety instructions" accent={colors.warning} right={<ShieldAlert color={colors.warning} size={22} />}>
          <AppText>{wo.safety_instructions}</AppText>
        </Card>
      ) : null}

      <Card title="Details">
        <InfoRow label="Site" value={`${wo.site.name} (${wo.site.code})`} />
        <InfoRow
          label="Zone"
          value={wo.zone ? `${wo.zone.name} (${wo.zone.code})` : null}
          detail={wo.zone?.is_restricted ? 'Restricted zone: authorisation required' : null}
        />
        <InfoRow
          label="Due"
          value={wo.due_at ? formatDateTime(wo.due_at) : 'No due date'}
          detail={overdue ? 'Overdue' : null}
        />
        <InfoRow label="Assigned by" value={`${wo.created_by.full_name} (${wo.created_by.employee_id})`} />
        <InfoRow label="Reviewer" value={wo.reviewer ? `${wo.reviewer.full_name} (${wo.reviewer.employee_id})` : null} last />
        <AppText variant="label" muted>
          Description
        </AppText>
        <AppText>{wo.description}</AppText>
      </Card>

      <Card title="Actions">
        {actions.length === 0 ? (
          <AppText muted>
            {status === 'SUBMITTED_FOR_REVIEW'
              ? 'Waiting for your supervisor to review this work.'
              : 'This work order is closed. No further actions are needed from you.'}
          </AppText>
        ) : pending ? (
          <View style={styles.gap}>
            <AppText variant="bodyStrong">{ACTION_LABELS[pending]}</AppText>
            {needsSafety ? (
              <CheckRow
                checked={safetyOk}
                onChange={setSafetyOk}
                label="I have read and understood the safety instructions for this work."
              />
            ) : null}
            <TextField
              label={needsNote ? (pending === 'hold' ? 'Reason (required)' : 'Note (required)') : 'Note (optional)'}
              value={note}
              onChangeText={setNote}
              multiline
              maxLength={2000}
            />
            <Button label={`Save: ${ACTION_LABELS[pending]}`} onPress={confirmSave} disabled={!canSave} loading={saving} />
            <Button label="Cancel" variant="ghost" onPress={() => setPending(null)} />
            <AppText variant="caption" muted>
              Saved on this device first, then sent to the server when it can be reached.
            </AppText>
          </View>
        ) : (
          actions.map((a, i) => (
            <Button key={a} label={ACTION_LABELS[a]} variant={i === 0 ? 'primary' : 'secondary'} onPress={() => choose(a)} />
          ))
        )}
      </Card>

      <Card title="History">
        {rows.filter(isInFlight).map((r) => (
          <TimelineItem
            key={r.id}
            title={actionOf(r)}
            meta={`${formatDateTime(r.device_recorded_at)} · on this device`}
            note={(JSON.parse(r.payload) as QueuedAction).note ?? null}
            tag={SYNC_LABEL[r.sync_status]}
          />
        ))}
        {events === null ? (
          <AppText muted>History has not been downloaded to this device.</AppText>
        ) : (
          [...events]
            .reverse()
            .map((e) => (
              <TimelineItem
                key={e.id}
                title={ACTION_PAST[e.action] ?? e.action}
                meta={`${formatDateTime(e.device_recorded_at ?? e.server_received_at)} · ${e.actor.full_name}`}
                note={e.note}
              />
            ))
        )}
      </Card>
    </Screen>
  );
}

function actionOf(r: OutboxRow): string {
  const a = (JSON.parse(r.payload) as QueuedAction).action;
  return ACTION_LABELS[a] ?? a;
}

function TimelineItem({ title, meta, note, tag }: { title: string; meta: string; note: string | null; tag?: string }) {
  return (
    <View style={styles.item}>
      <View style={[styles.dot, tag ? { backgroundColor: colors.warning } : null]} />
      <View style={styles.itemText}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="caption" muted>
          {meta}
        </AppText>
        {tag ? (
          <AppText variant="caption" color={colors.warning}>
            {tag}
          </AppText>
        ) : null}
        {note ? <AppText>{note}</AppText> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space.sm },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  item: { flexDirection: 'row', gap: space.md },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 7, backgroundColor: colors.primary },
  itemText: { flex: 1, gap: 2 },
});
