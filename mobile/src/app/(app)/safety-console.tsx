/**
 * For supervisors, safety officers and administrators: open SOS, health alarms and active alerts,
 * refreshed every 15 seconds while this screen is open. Sending alerts, evacuation boards and
 * equipment registration are done from /docs for now (no admin portal yet).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { messageFor } from '@/api/errors';
import { api } from '@/api/operations';
import type { AlarmOut, EmergencyOut } from '@/api/types';
import { AppText, Banner, Button, Card, EmptyState, Screen, StatusPill, TextField } from '@/components';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { KIND_LABEL } from '@/domain/safety';
import { isResponder, useSafetyConsole } from '@/hooks/useSafety';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { callSite } from '@/services/emergencyContact';
import { colors, space } from '@/theme';
import { formatDateTime, formatRelative } from '@/utils/format';

const ALARM_LABEL: Record<AlarmOut['kind'], string> = {
  WORKER_CONTACT_LOST: 'No contact',
  WORKER_LOW_BATTERY: 'Low phone battery',
  DEVICE_OFFLINE: 'Equipment not reporting',
  DEVICE_FAULT: 'Equipment fault',
  DEVICE_ON_BATTERY: 'Power failure',
};

export default function SafetyConsoleScreen() {
  const { profile } = useWorkerProfile();
  const allowed = isResponder(profile?.role);
  const q = useSafetyConsole(allowed);
  const data = q.data?.data;

  if (!allowed) {
    return (
      <Screen edges={[]}>
        <EmptyState title="For responders only" message="Supervisors, safety officers and administrators use this screen." />
      </Screen>
    );
  }
  return (
    <Screen edges={[]} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Banner
        tone="warning"
        icon="warning"
        message="Shown only while this app is open (no push notifications yet). Keep the site's own alarm and radio procedures running."
      />
      <SavedCopyNote fromCache={q.data?.fromCache} fetchedAt={q.data?.fetchedAt} />
      {q.isError && !data ? <Banner tone="danger" icon="error" message={messageFor(q.error)} /> : null}

      <Card title={`SOS (${data?.emergencies.length ?? 0} open)`}>
        {data && data.emergencies.length === 0 ? <AppText muted>No open SOS.</AppText> : null}
        {data?.emergencies.map((e) => <EmergencyItem key={e.id} e={e} readOnly={!!q.data?.fromCache} />)}
      </Card>

      <Card title={`Alarms (${data?.alarms.length ?? 0} open)`}>
        {data && data.alarms.length === 0 ? <AppText muted>No open alarms.</AppText> : null}
        {data?.alarms.map((a) => <AlarmItem key={a.id} a={a} readOnly={!!q.data?.fromCache} />)}
      </Card>

      <Card title={`Active alerts (${data?.alerts.length ?? 0})`}>
        {data && data.alerts.length === 0 ? <AppText muted>No active alerts.</AppText> : null}
        {data?.alerts.map((a) => (
          <View key={a.id} style={styles.item}>
            <AppText variant="bodyStrong">
              {a.is_evacuation ? 'EVACUATION: ' : ''}
              {a.title}
            </AppText>
            <AppText muted>
              {a.site_name ?? 'All sites'} · {formatRelative(a.created_at)} · safe {a.response_counts?.SAFE ?? 0}, need help{' '}
              {a.response_counts?.NEED_HELP ?? 0}, seen {a.response_counts?.ACKNOWLEDGED ?? 0}
            </AppText>
          </View>
        ))}
        <AppText variant="caption" muted>
          Send alerts and see who is unaccounted for under /manage/safety-alerts in the API docs.
        </AppText>
      </Card>
    </Screen>
  );
}

function useAct() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['ops', 'console'] });
      return true;
    } catch (e) {
      Alert.alert('Not sent', messageFor(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, act };
}

function EmergencyItem({ e, readOnly }: { e: EmergencyOut; readOnly: boolean }) {
  const [text, setText] = useState('');
  const { busy, act } = useAct();
  const late = (Date.parse(e.server_received_at) - Date.parse(e.device_recorded_at)) / 60_000;
  return (
    <View style={styles.item}>
      <StatusPill label={e.status === 'OPEN' ? 'No reply yet' : `Replied by ${e.acknowledged_by}`} tone={e.status === 'OPEN' ? 'danger' : 'warning'} />
      <AppText variant="bodyStrong" color={colors.danger}>
        {e.number} {KIND_LABEL[e.kind]}: {e.worker.full_name} ({e.worker.employee_id})
        {e.people_count > 1 ? `, ${e.people_count} people` : ''}
      </AppText>
      <AppText>
        {e.site_name ?? 'Site not known'}.{' '}
        {e.checkpoint_code
          ? `Last at checkpoint ${e.checkpoint_code} (${e.checkpoint_name})${e.position_recorded_at ? `, scanned ${formatRelative(e.position_recorded_at)}` : ''}.`
          : e.latitude != null && e.longitude != null
            ? `Last position (${e.position_source}): ${e.latitude.toFixed(6)}, ${e.longitude.toFixed(6)}.`
            : 'No position.'}
      </AppText>
      {e.note ? <AppText>“{e.note}”</AppText> : null}
      <AppText variant="caption" muted>
        Raised {formatDateTime(e.device_recorded_at)}
        {late >= 2 && !e.device_clock_suspect ? ` · reached the server ${Math.round(late)} min later (phone was out of contact)` : ''}
        {e.device_clock_suspect ? ' · phone clock looks wrong' : ''}
      </AppText>
      {e.response_message ? <AppText muted>Last reply: “{e.response_message}”</AppText> : null}
      {e.site_emergency_phone ? (
        <Button label={`Call site emergency line ${e.site_emergency_phone}`} variant="secondary" onPress={() => void callSite(e.site_emergency_phone!)} />
      ) : null}
      {readOnly ? null : (
        <>
          <TextField label="Message to the worker" value={text} onChangeText={setText} multiline maxLength={2000} />
          <View style={styles.row}>
            <View style={styles.flex}>
              <Button
                label={e.status === 'OPEN' ? 'Acknowledge and reply' : 'Send reply'}
                variant="danger"
                loading={busy}
                disabled={!text.trim()}
                onPress={() => void act(() => api.respondToEmergency(e.id, text.trim())).then((ok) => ok && setText(''))}
              />
            </View>
            <View style={styles.flex}>
              <Button
                label="Close"
                variant="secondary"
                disabled={busy || !text.trim()}
                onPress={() =>
                  Alert.alert('Close this SOS?', 'Use your message as the closing note.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Close', onPress: () => void act(() => api.resolveEmergency(e.id, text.trim())) },
                  ])
                }
              />
            </View>
          </View>
        </>
      )}
    </View>
  );
}

function AlarmItem({ a, readOnly }: { a: AlarmOut; readOnly: boolean }) {
  const [text, setText] = useState('');
  const { busy, act } = useAct();
  return (
    <View style={styles.item}>
      <StatusPill label={ALARM_LABEL[a.kind]} tone={a.acknowledged_at ? 'warning' : 'danger'} />
      <AppText variant="bodyStrong">
        {a.subject_name}
        {a.site_name ? ` · ${a.site_name}` : ''}
      </AppText>
      <AppText>{a.message}</AppText>
      <AppText variant="caption" muted>
        Raised {formatRelative(a.raised_at)}
        {a.acknowledged_at ? ` · ${a.acknowledged_by} is checking: “${a.acknowledge_note}”` : ''}
      </AppText>
      {readOnly || a.acknowledged_at ? null : (
        <>
          <TextField label="What you are doing" value={text} onChangeText={setText} maxLength={500} />
          <Button
            label="I'm checking this"
            variant="secondary"
            loading={busy}
            disabled={!text.trim()}
            onPress={() => void act(() => api.acknowledgeAlarm(a.id, text.trim()))}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  flex: { flex: 1 },
  item: { gap: space.xs, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
});
