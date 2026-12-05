import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ApiError, messageFor } from '@/api/errors';
import { AppText, Banner, Button, Card, InfoRow, Screen, StatusPill } from '@/components';
import { PhotoStrip } from '@/components/PhotoStrip';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { SyncChip } from '@/components/SyncChip';
import { DEFECT_STATUS_VIEW } from '@/domain/defects';
import { useDefect, useDefectOptions } from '@/hooks/useQuality';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { colors, space } from '@/theme';
import { formatDateTime } from '@/utils/format';

export default function DefectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const q = useDefect(id);
  const options = useDefectOptions();
  const { profile } = useWorkerProfile();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await q.refetch();
    setRefreshing(false);
  };

  if (q.isLoading) {
    return (
      <Screen edges={['bottom']}>
        <AppText muted>Loading report…</AppText>
      </Screen>
    );
  }
  if (!q.data) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return (
      <Screen edges={['bottom']}>
        <Banner tone={notFound ? 'danger' : 'warning'} icon={notFound ? 'error' : 'offline'}
          title={notFound ? 'Report not available' : 'Not downloaded yet'}
          message={notFound ? 'This report does not exist or was not made by you.'
            : `${messageFor(q.error)} This report has not been saved on this device before.`} />
        <Button label="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    );
  }

  const src = q.data;

  if (src.kind === 'device') {
    const p = src.payload;
    const cat = options.data?.data.categories.find((c) => c.id === p.category_id);
    const sev = options.data?.data.severity_levels.find((s) => s.id === p.severity_id);
    const site = profile?.sites.find((s) => s.id === p.site_id);
    const problem = src.row.sync_status === 'FAILED' || src.row.sync_status === 'CONFLICT_REQUIRES_REVIEW';
    return (
      <Screen edges={['bottom']} onRefresh={onRefresh} refreshing={refreshing}>
        <Stack.Screen options={{ title: 'Defect report' }} />
        <AppText variant="title">{p.title}</AppText>
        <SyncChip rows={[src.row]} />
        {problem ? (
          <Banner tone="danger" icon="error" title="Not accepted by the server"
            message={src.row.error_details ?? 'No reason given.'} />
        ) : (
          <Banner tone="warning" icon="offline"
            message="Saved on this device and not yet received by the server. It gets its number when it arrives." />
        )}
        <Card title="Details">
          <InfoRow label="Site" value={site?.name ?? null} />
          <InfoRow label="Category" value={cat?.name ?? null} />
          <InfoRow label="Severity" value={sev?.name ?? null} />
          <InfoRow label="Recorded on this device" value={formatDateTime(p.device_recorded_at)} last />
          <AppText>{p.description}</AppText>
        </Card>
        <Card title="Evidence">
          <PhotoStrip fileIds={p.file_ids ?? []} />
        </Card>
      </Screen>
    );
  }

  const d = src.data;
  const v = DEFECT_STATUS_VIEW[d.status];
  const history = src.kind === 'server' ? src.data.history : null;
  return (
    <Screen edges={['bottom']} onRefresh={onRefresh} refreshing={refreshing}>
      <Stack.Screen options={{ title: d.number }} />
      <View style={styles.gap}>
        <StatusPill label={v.label} tone={v.tone} />
        <AppText variant="title">{d.title}</AppText>
      </View>
      <SavedCopyNote fromCache={src.kind === 'summary' || (src.kind === 'server' && src.fromCache)} fetchedAt={src.fetchedAt} />
      <Card title="Details">
        <InfoRow label="Site" value={`${d.site.name} (${d.site.code})`} />
        <InfoRow label="Zone" value={d.zone?.name ?? null} />
        <InfoRow label="Category" value={d.category.name} />
        <InfoRow label="Severity" value={d.severity.name} />
        <InfoRow label="Reported" value={formatDateTime(d.reported_at)} detail="Time on your device when you reported it" />
        <InfoRow label="Action by" value={d.action_owner ? d.action_owner.full_name : 'Not assigned yet'} last />
        <AppText>{d.description}</AppText>
      </Card>
      <Card title="Evidence">
        <PhotoStrip fileIds={d.file_ids} />
      </Card>
      <Card title="Follow-up">
        {history === null ? (
          <AppText muted>The follow-up history is not on this device yet.</AppText>
        ) : (
          [...history].reverse().map((h, i) => (
            <View key={`${h.created_at}-${i}`} style={styles.event}>
              <AppText variant="bodyStrong">{DEFECT_STATUS_VIEW[h.to_status as keyof typeof DEFECT_STATUS_VIEW]?.label ?? h.to_status}</AppText>
              <AppText variant="caption" muted>
                {formatDateTime(h.created_at)} · {h.actor.full_name}
              </AppText>
              {h.note ? <AppText>{h.note}</AppText> : null}
            </View>
          ))
        )}
        <AppText variant="caption" color={colors.textMuted}>
          Supervisors and safety officers decide what happens next; you are notified of each change.
        </AppText>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space.sm },
  event: { gap: 2 },
});
