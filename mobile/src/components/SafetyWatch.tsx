/**
 * Runs on every signed-in screen:
 *  - starts the phone's safety check and, while on shift, the background shift safety service;
 *  - shows, above whatever screen is open, the things that must not be missed: this phone's own
 *    alarm, an unanswered evacuation or critical alert, and (for responders) any new SOS or alarm.
 * Responders only see SOS while their app is open: there is no push delivery in this version.
 */
import { router, usePathname } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCurrentShift } from '@/hooks/useOperations';
import { isResponder, useMyAlerts, useSafetyConsole, useSafetyRecords } from '@/hooks/useSafety';
import { useWorkerProfile } from '@/hooks/useWorkerProfile';
import { KIND_LABEL, latestAnswer } from '@/domain/safety';
import { runSafetyCheck, silenceAlarm, startSafetyMonitor, useSafetyMonitor } from '@/services/safetyMonitor';
import { startShiftService, stopShiftService } from '@/services/shiftService';
import { colors, radius, space } from '@/theme';
import { AppText } from './AppText';
import { Button } from './Button';

const NEW_ITEM_PATTERN = [0, 900, 300, 900, 300, 900];

export function SafetyWatch() {
  const { shift } = useCurrentShift();
  const shiftKnown = shift !== undefined;
  const shiftId = shift?.id ?? null;

  useEffect(() => startSafetyMonitor(), []);
  useEffect(() => {
    if (!shiftKnown) return;
    if (shiftId) void startShiftService().then(() => runSafetyCheck({ forceHeartbeat: true }));
    else void stopShiftService().then(() => runSafetyCheck());
  }, [shiftId, shiftKnown]);
  useEffect(
    () => () => {
      void stopShiftService(); // signed out
    },
    [],
  );

  return <Overlay />;
}

type Item = { id: string; tone: 'danger' | 'warning'; title: string; body: string; actions: 'alarm' | 'alert' | 'console' };

function Overlay() {
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const { profile } = useWorkerProfile();
  const responder = isResponder(profile?.role);
  const consoleQ = useSafetyConsole(responder, 20_000);
  const alerts = useMyAlerts();
  const records = useSafetyRecords();
  const monitor = useSafetyMonitor();
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const lastVibrated = useRef('');

  const items: Item[] = [];
  const alarm = monitor.items.find((i) => i.status === 'alarm');
  // Silenced alarms come back at the first check after the silence ends.
  if (alarm && (monitor.checkedAt ?? 0) >= monitor.silencedUntil) {
    items.push({ id: `self:${alarm.key}`, tone: 'danger', title: alarm.title, body: alarm.detail, actions: 'alarm' });
  }
  for (const a of alerts.data?.data ?? []) {
    if (a.ended_at || !(a.is_evacuation || a.severity === 'CRITICAL')) continue;
    if (latestAnswer(a, records.data ?? [])) continue;
    items.push({
      id: `alert:${a.id}`,
      tone: 'danger',
      title: `${a.is_evacuation ? 'EVACUATE: ' : ''}${a.title}`,
      body: `${a.body}${a.assembly_point ? ` Go to: ${a.assembly_point}.` : ''}`,
      actions: 'alert',
    });
  }
  if (responder && path !== '/safety-console') {
    const c = consoleQ.data?.data;
    for (const e of c?.emergencies ?? []) {
      if (e.status !== 'OPEN') continue;
      items.push({
        id: `sos:${e.id}`,
        tone: 'danger',
        title: `SOS ${KIND_LABEL[e.kind]}: ${e.worker.full_name}${e.people_count > 1 ? ` +${e.people_count - 1}` : ''}`,
        body: `${e.site_name ?? 'Site not known'}${e.checkpoint_code ? `, last at checkpoint ${e.checkpoint_code}` : ''}. No one has replied yet.`,
        actions: 'console',
      });
    }
    for (const a of c?.alarms ?? []) {
      if (a.acknowledged_at) continue;
      items.push({ id: `alarm:${a.id}`, tone: 'warning', title: a.subject_name, body: a.message, actions: 'console' });
    }
  }
  const shown = items.filter((i) => !dismissed.has(i.id) || i.actions === 'alarm');

  // Vibrate when something new appears (not again for the same set).
  const key = shown.filter((i) => i.actions !== 'alarm').map((i) => i.id).join('|');
  useEffect(() => {
    const before = new Set(lastVibrated.current.split('|'));
    if (key.split('|').some((k) => k && !before.has(k))) Vibration.vibrate(NEW_ITEM_PATTERN);
    lastVibrated.current = key;
  }, [key]);

  if (shown.length === 0) return null;
  const first = shown[0]!;
  const more = shown.length - 1;
  const dismiss = (id: string) => setDismissed((d) => new Set(d).add(id));

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + space.sm }]}>
      <View
        style={[styles.box, { borderColor: first.tone === 'danger' ? colors.danger : colors.warning }]}
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
      >
        <AppText variant="bodyStrong" color={first.tone === 'danger' ? colors.danger : colors.warning}>
          {first.title}
        </AppText>
        <AppText numberOfLines={4}>{first.body}</AppText>
        {more > 0 ? (
          <AppText variant="caption" muted>
            and {more} more
          </AppText>
        ) : null}
        <View style={styles.row}>
          {first.actions === 'alarm' ? (
            <>
              <View style={styles.flex}>
                <Button label="I've seen this" variant="secondary" onPress={() => silenceAlarm()} />
              </View>
              <View style={styles.flex}>
                <Button label="Open Safety" onPress={() => router.navigate('/safety')} />
              </View>
            </>
          ) : first.actions === 'alert' ? (
            <View style={styles.flex}>
              <Button label="Answer in Safety" variant="danger" onPress={() => router.navigate('/safety')} />
            </View>
          ) : (
            <>
              <View style={styles.flex}>
                <Button label="Later" variant="secondary" onPress={() => dismiss(first.id)} />
              </View>
              <View style={styles.flex}>
                <Button label="Open console" variant="danger" onPress={() => router.navigate('/safety-console')} />
              </View>
            </>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: space.md, right: space.md, zIndex: 100 },
  box: {
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.xs,
    elevation: 12,
  },
  row: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
  flex: { flex: 1 },
});
