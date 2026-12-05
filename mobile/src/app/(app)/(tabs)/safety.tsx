import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import type { AlertOut, AlertResponseStatus, EmergencyKind } from '@/api/types';
import { AppText, Banner, Button, Card, Screen, StatusPill, TextField } from '@/components';
import { AppHeader } from '@/components/AppHeader';
import { ChoiceChips } from '@/components/ChoiceChips';
import { SavedCopyNote } from '@/components/SavedCopyNote';
import { SosButton } from '@/components/SosButton';
import { ageMs } from '@/domain/geo';
import { ANSWER_LABEL, EMERGENCY_KINDS, KIND_LABEL, latestAnswer, type SosView } from '@/domain/safety';
import { useCurrentShift } from '@/hooks/useOperations';
import { isResponder, useMyAlerts, useMySos, useSafetyRecords } from '@/hooks/useSafety';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { answerAlert, cancelSos, raiseSos, updateSos } from '@/services/actions';
import { callSite, sosMessage, textSite } from '@/services/emergencyContact';
import { useCurrentFix } from '@/services/positioning';
import { runSafetyCheck, silenceAlarm, useSafetyMonitor } from '@/services/safetyMonitor';
import { colors, space, type Tone } from '@/theme';
import { formatDateTime, formatRelative } from '@/utils/format';

const CHECK_TONE: Record<string, Tone> = { ok: 'success', warning: 'warning', alarm: 'danger' };

export default function SafetyScreen() {
  const router = useRouter();
  const { profile } = useWorkerProfile();
  const { shift } = useCurrentShift();
  const fix = useCurrentFix();
  const sos = useMySos();
  const alerts = useMyAlerts();
  const records = useSafetyRecords();

  const site =
    profile?.sites.find((s) => s.id === shift?.siteId) ?? profile?.sites.find((s) => s.is_primary) ?? profile?.sites[0] ?? null;
  const phone = site?.emergency_phone ?? null;

  const [kind, setKind] = useState<EmergencyKind | null>(null);
  const [people, setPeople] = useState(1);
  const [note, setNote] = useState('');

  const send = async () => {
    try {
      await raiseSos({ kind: kind ?? 'OTHER', peopleCount: people, note, siteId: site?.id ?? null, shiftId: shift?.id ?? null, fix });
      setNote('');
      void runSafetyCheck();
    } catch (e) {
      Alert.alert('The SOS could not be saved', `${e instanceof Error ? e.message : ''} Use your radio or call for help now.`);
    }
  };

  const smsBody = (k: EmergencyKind, n: number, extra?: string | null) =>
    sosMessage({
      kind: k,
      peopleCount: n,
      name: profile?.full_name ?? '',
      employeeId: profile?.employee_id ?? '',
      siteName: site?.name ?? null,
      fix,
      note: extra,
    });

  const contactButtons = (k: EmergencyKind, n: number, extra?: string | null) =>
    phone ? (
      <View style={styles.row}>
        <View style={styles.flex}>
          <Button label={`Call ${phone}`} variant="secondary" onPress={() => void callSite(phone)} />
        </View>
        <View style={styles.flex}>
          <Button label="Text SOS" variant="secondary" onPress={() => void textSite(phone, smsBody(k, n, extra))} />
        </View>
      </View>
    ) : (
      <AppText variant="caption" muted>
        {site ? `${site.name} has no emergency phone number in NAVI-SYNC.` : 'No site is assigned to you.'} Ask your
        administrator to add one. Until then, use your radio.
      </AppText>
    );

  const active = sos.views.filter((v) => !['RESOLVED', 'CANCELLED'].includes(v.state));
  const past = sos.views.filter((v) => ['RESOLVED', 'CANCELLED'].includes(v.state)).slice(0, 5);
  const activeAlerts = (alerts.data?.data ?? []).filter((a) => !a.ended_at);
  const endedAlerts = (alerts.data?.data ?? []).filter((a) => a.ended_at);

  return (
    <Screen refreshing={sos.server.isRefetching} onRefresh={() => void Promise.all([sos.refetch(), alerts.refetch(), runSafetyCheck({ forceHeartbeat: true })])}>
      <AppHeader title="Safety" />
      <Banner
        tone="warning"
        icon="warning"
        message="NAVI-SYNC is not a certified safety system. It adds to, and never replaces, your site's alarms, radio and emergency procedures."
      />

      {active.map((v) => (
        <SosCard key={v.id} v={v} contact={contactButtons(v.kind, v.peopleCount)} />
      ))}

      <Card title="Raise an SOS" accent={colors.dangerSolid}>
        <ChoiceChips
          label="What is happening (optional)"
          options={EMERGENCY_KINDS.map((k) => ({ value: k.value, label: k.label, detail: k.detail || null, tone: k.value === 'TRAPPED' ? 'danger' : undefined }))}
          value={kind}
          onChange={setKind}
          allowClear
        />
        <View style={styles.row}>
          <AppText style={styles.flex}>People with you, including you: {people}</AppText>
          <Button label="−" variant="secondary" onPress={() => setPeople((n) => Math.max(1, n - 1))} />
          <Button label="+" variant="secondary" onPress={() => setPeople((n) => Math.min(500, n + 1))} />
        </View>
        <TextField label="Anything responders should know (optional)" value={note} onChangeText={setNote} multiline maxLength={2000} />
        <AppText variant="caption" muted>
          {fix
            ? `Sent with your last position: ${fix.label ?? 'a map point'} (${fix.source === 'CHECKPOINT' ? 'checkpoint scan' : fix.source === 'GPS' ? 'GPS' : 'step estimate'}, ${formatRelative(fix.recordedAt)}${ageMs(fix) > 30 * 60_000 ? ', old' : ''}).`
            : 'No position is known. If you safely can, scan the nearest checkpoint first; otherwise send without one.'}
        </AppText>
        <SosButton label={`Hold to send${kind ? `: ${KIND_LABEL[kind]}` : ''}`} onSend={() => void send()} />
        <AppText variant="caption" muted>
          Saved on this phone at once and sent to safety officers, administrators and your supervisor as soon as the
          phone reaches the server. This screen says when it has been delivered.
        </AppText>
        {contactButtons(kind ?? 'OTHER', people, note)}
      </Card>

      <SelfCheckCard />

      <Card title={`Safety alerts (${activeAlerts.length} active)`}>
        <SavedCopyNote fromCache={alerts.data?.fromCache} fetchedAt={alerts.data?.fetchedAt} />
        {alerts.isError && !alerts.data ? (
          <AppText muted>Alerts could not be loaded and none are saved on this phone yet.</AppText>
        ) : activeAlerts.length === 0 ? (
          <AppText muted>No active alerts for your sites.</AppText>
        ) : (
          activeAlerts.map((a) => <AlertItem key={a.id} a={a} />)
        )}
        {endedAlerts.length ? (
          <AppText variant="caption" muted>
            Ended in the last day: {endedAlerts.map((a) => a.title).join(', ')}.
          </AppText>
        ) : null}
      </Card>

      {past.length ? (
        <Card title="Earlier SOS">
          {past.map((v) => (
            <View key={v.id} style={styles.item}>
              <AppText variant="bodyStrong">
                {KIND_LABEL[v.kind]} · {formatDateTime(v.raisedAt)}
              </AppText>
              <AppText muted>
                {v.headline}
                {v.detail ? `: ${v.detail}` : ''}
              </AppText>
            </View>
          ))}
        </Card>
      ) : null}

      {isResponder(profile?.role) ? (
        <Card title="Responders">
          <AppText muted>Open SOS, equipment and contact alarms, and alerts for your organisation.</AppText>
          <Button label="Open safety console" onPress={() => router.push('/safety-console')} />
        </Card>
      ) : null}
      {records.isError ? <AppText muted>Safety records on this phone could not be read.</AppText> : null}
    </Screen>
  );
}

function SosCard({ v, contact }: { v: SosView; contact: ReactNode }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const delivered = !!v.server || v.state === 'DELIVERED';
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      setText('');
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : '');
    } finally {
      setBusy(false);
    }
  };
  const withdraw = () => {
    if (!text.trim()) {
      Alert.alert('Say why', 'Type why you are withdrawing it (for example: "Got out through exit B, nobody hurt").');
      return;
    }
    Alert.alert('Withdraw this SOS?', 'Responders are told you no longer need help.', [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Withdraw', style: 'destructive', onPress: () => void run(() => cancelSos(v.id, text)) },
    ]);
  };
  return (
    <Card title={`SOS ${KIND_LABEL[v.kind]}${v.server ? ` · ${v.server.number}` : ''}`} accent={colors.dangerSolid}>
      <StatusPill
        label={{ NOT_SENT: 'Not delivered', REFUSED: 'Not delivered', DELIVERED: 'Delivered, no reply yet', ACKNOWLEDGED: 'Received', RESOLVED: 'Closed', CANCELLED: 'Withdrawn' }[v.state]}
        tone={v.tone}
      />
      <AppText variant="bodyStrong" color={v.tone === 'danger' ? colors.danger : v.tone === 'success' ? colors.success : colors.warning}>
        {v.headline}
      </AppText>
      {v.detail ? <AppText>{v.state === 'ACKNOWLEDGED' ? `“${v.detail}”` : v.detail}</AppText> : null}
      <AppText variant="caption" muted>
        Raised {formatDateTime(v.raisedAt)} · {v.peopleCount} {v.peopleCount === 1 ? 'person' : 'people'}
        {v.server ? ` · reached the server ${formatRelative(v.server.server_received_at)}` : ''}
      </AppText>
      {v.cancelPending ? <AppText color={colors.warning}>Your withdrawal is saved on this phone and not yet delivered.</AppText> : null}
      {v.needsOtherMeans ? contact : null}
      {delivered ? (
        <>
          <TextField label="Update or reason" value={text} onChangeText={setText} multiline maxLength={2000} />
          <View style={styles.row}>
            <View style={styles.flex}>
              <Button
                label="Send update"
                variant="secondary"
                loading={busy}
                disabled={!text.trim()}
                onPress={() => void run(() => updateSos(v.id, { note: text }))}
              />
            </View>
            <View style={styles.flex}>
              <Button label="Withdraw SOS" variant="ghost" disabled={busy || v.cancelPending} onPress={withdraw} />
            </View>
          </View>
        </>
      ) : null}
    </Card>
  );
}

function AlertItem({ a }: { a: AlertOut }) {
  const records = useSafetyRecords();
  const fix = useCurrentFix();
  const answer = latestAnswer(a, records.data ?? []);
  const choices: AlertResponseStatus[] = a.is_evacuation ? ['SAFE', 'NEED_HELP'] : ['ACKNOWLEDGED'];
  const save = (status: AlertResponseStatus) =>
    void answerAlert(a.id, status, fix).catch((e) => Alert.alert('Could not save', e instanceof Error ? e.message : ''));
  const tone: Tone = a.is_evacuation || a.severity === 'CRITICAL' ? 'danger' : a.severity === 'WARNING' ? 'warning' : 'info';
  return (
    <View style={styles.item}>
      <StatusPill label={a.is_evacuation ? 'Evacuation' : a.severity} tone={tone} />
      <AppText variant="bodyStrong">{a.title}</AppText>
      <AppText>{a.body}</AppText>
      {a.assembly_point ? <AppText variant="bodyStrong">Go to: {a.assembly_point}</AppText> : null}
      <AppText variant="caption" muted>
        {a.site_name ?? 'All sites'} · from {a.created_by} · {formatRelative(a.created_at)}
      </AppText>
      {answer ? (
        <AppText color={answer.confirmed ? colors.success : colors.warning}>
          Your answer: {ANSWER_LABEL[answer.status]} ({answer.confirmed ? 'received by the server' : 'saved on this phone, not yet delivered'})
        </AppText>
      ) : null}
      <View style={styles.row}>
        {choices.map((c) => (
          <View key={c} style={styles.flex}>
            <Button label={ANSWER_LABEL[c]} variant={c === 'NEED_HELP' ? 'danger' : 'secondary'} onPress={() => save(c)} />
          </View>
        ))}
      </View>
    </View>
  );
}

function SelfCheckCard() {
  const m = useSafetyMonitor();
  const [busy, setBusy] = useState(false);
  const checkNow = async () => {
    setBusy(true);
    try {
      await runSafetyCheck({ forceHeartbeat: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Phone safety check" right={<StatusPill label={{ ok: 'OK', warning: 'Warning', alarm: 'ALARM' }[m.status]} tone={CHECK_TONE[m.status]} />}>
      <AppText variant="caption" muted>
        {m.onShift
          ? 'On shift: this phone checks in with the server every 5 minutes. If it stops, your supervisors and safety officers are alerted.'
          : 'Check-ins to the server start when you check in to a shift.'}{' '}
        It checks this phone only; radios, power and other site equipment report to the server themselves.
      </AppText>
      {m.items.map((i) => (
        <View key={i.key} style={styles.item}>
          <StatusPill label={i.title} tone={CHECK_TONE[i.status]} />
          {i.detail ? <AppText muted>{i.detail}</AppText> : null}
        </View>
      ))}
      <AppText variant="caption" muted>
        {m.checkedAt ? `Checked ${formatRelative(new Date(m.checkedAt).toISOString())}.` : 'Not checked yet.'}
        {m.lastHeartbeatAt ? ` Last check-in received ${formatRelative(new Date(m.lastHeartbeatAt).toISOString())}.` : ''}
        {m.lastHeartbeatError ? ` Last check-in failed: ${m.lastHeartbeatError}` : ''}
        {m.onShift ? ` Background service: ${{ running: 'running', stopped: 'not running', unavailable: 'not available in this build' }[m.service]}.` : ''}
      </AppText>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Button label="Check now" variant="secondary" loading={busy} onPress={() => void checkNow()} />
        </View>
        {m.status === 'alarm' ? (
          <View style={styles.flex}>
            <Button label="Stop vibrating" variant="ghost" onPress={() => silenceAlarm()} />
          </View>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  item: { gap: space.xs, paddingVertical: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
});
