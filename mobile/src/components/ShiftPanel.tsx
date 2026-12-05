import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { ApiError, messageFor } from '@/api/errors';
import { isPlanOpen, SHIFT_EVENT_LABELS, SHIFT_STATUS_VIEW, durationText } from '@/domain/shifts';
import { useCurrentShift, useShiftAssignments } from '@/hooks/useOperations';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { shiftActions } from '@/services/actions';
import { colors, space } from '@/theme';
import { formatDateTime, formatRelative } from '@/utils/format';
import { AppText } from './AppText';
import { Banner } from './Banner';
import { Button } from './Button';
import { Card } from './Card';
import { InfoRow } from './InfoRow';
import { StatusPill } from './StatusPill';

function timeRange(start: string, end: string): string {
  const t = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${formatDateTime(start)} – ${t(end)}`;
}

export function ShiftPanel() {
  const router = useRouter();
  const { profile } = useWorkerProfile();
  const current = useCurrentShift();
  const plans = useShiftAssignments();
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      Alert.alert('Could not save', !(e instanceof ApiError) && e instanceof Error ? e.message : messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const shift = current.shift;
  const openPlans = (plans.data?.data ?? []).filter((p) => isPlanOpen(p.planned_start, p.planned_end));
  const laterPlans = (plans.data?.data ?? []).filter((p) => !openPlans.includes(p)).slice(0, 2);
  const sites = profile?.sites ?? [];

  const confirmCheckOut = (id: string, siteId: string | null) =>
    Alert.alert('Check out?', 'This ends your shift. It is saved on this device straight away and sent to the server when it can be reached.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Check out', style: 'destructive', onPress: () => void run('out', () => shiftActions.checkOut(id, siteId)) },
    ]);

  const problems = current.problems.length ? (
    <Banner
      tone="danger"
      icon="error"
      title="A shift record was not accepted"
      message={current.problems[current.problems.length - 1]?.error_details ?? 'See the sync centre for details.'}
      action={<Button label="Open sync centre" variant="ghost" onPress={() => router.push('/sync')} />}
    />
  ) : null;

  const savedNote = current.server?.fromCache ? (
    <AppText variant="caption" muted>
      Server state last received {formatRelative(current.server.fetchedAt)}; the server cannot be reached now.
    </AppText>
  ) : null;

  if (current.isLoading) {
    return (
      <Card title="Shift">
        <AppText muted>Loading your shift…</AppText>
      </Card>
    );
  }

  if (shift) {
    const view = SHIFT_STATUS_VIEW[shift.status];
    const mine = current.queued;
    return (
      <Card title="Shift" right={<StatusPill label={view.label} tone={view.tone} />}>
        <InfoRow label="Site" value={shift.siteName ?? 'Site details arrive when the check-in reaches the server'} />
        <InfoRow
          label="Checked in"
          value={formatDateTime(shift.checkInAt)}
          detail={`${durationText(shift.checkInAt, null)} so far, by this device's clock`}
          last
        />
        {mine.length ? (
          <View style={styles.gap}>
            <AppText variant="caption" color={colors.warning}>
              Saved on this device, not yet confirmed by the server:{' '}
              {mine.map((e) => SHIFT_EVENT_LABELS[e.type]).join(', ')}.
            </AppText>
          </View>
        ) : null}
        {savedNote}
        {problems}
        <View style={styles.gap}>
          {shift.status === 'ACTIVE' ? (
            <Button
              label="Start break"
              variant="secondary"
              loading={busy === 'break'}
              onPress={() => void run('break', () => shiftActions.breakStart(shift.id, shift.siteId))}
            />
          ) : (
            <Button
              label="End break"
              loading={busy === 'break'}
              onPress={() => void run('break', () => shiftActions.breakEnd(shift.id, shift.siteId))}
            />
          )}
          <Button label="Check out" variant="secondary" loading={busy === 'out'} onPress={() => confirmCheckOut(shift.id, shift.siteId)} />
        </View>
      </Card>
    );
  }

  return (
    <Card title="Shift" right={<StatusPill label="Not on shift" tone="neutral" />}>
      {shift === undefined ? (
        <AppText muted>
          Your shift status has not been received from the server yet. You can still check in: it is saved on this
          device and sent when the server can be reached.
        </AppText>
      ) : null}
      {savedNote}
      {problems}

      {openPlans.map((p) => (
        <View key={p.id} style={styles.gap}>
          <InfoRow label="Planned shift" value={`${p.site.name} (${p.site.code})`} detail={timeRange(p.planned_start, p.planned_end)} last />
          {p.notes ? <AppText muted>{p.notes}</AppText> : null}
          <Button
            label="Check in for this shift"
            loading={busy === p.id}
            disabled={!!busy}
            onPress={() => void run(p.id, () => shiftActions.checkIn(p.site.id, p.id))}
          />
        </View>
      ))}

      {sites.length === 0 ? (
        <AppText muted>You are not assigned to any site, so you cannot check in. Ask your supervisor.</AppText>
      ) : (
        <View style={styles.gap}>
          {openPlans.length ? (
            <AppText variant="label" muted>
              Or check in without a planned shift
            </AppText>
          ) : null}
          {sites.map((s) => (
            <Button
              key={s.id}
              label={`Check in at ${s.name}`}
              variant={openPlans.length ? 'secondary' : 'primary'}
              loading={busy === s.id}
              disabled={!!busy}
              onPress={() => void run(s.id, () => shiftActions.checkIn(s.id))}
            />
          ))}
        </View>
      )}

      {laterPlans.length ? (
        <View style={styles.gap}>
          <AppText variant="label" muted>
            Upcoming planned shifts
          </AppText>
          {laterPlans.map((p) => (
            <InfoRow key={p.id} label={p.site.name} value={timeRange(p.planned_start, p.planned_end)} detail={p.notes} last />
          ))}
        </View>
      ) : null}

      <AppText variant="caption" muted>
        Your location is not recorded with check-in in this version of the app.
      </AppText>
      <Button label="Shift history" variant="ghost" onPress={() => router.push('/shifts/history')} />
    </Card>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space.sm },
});
