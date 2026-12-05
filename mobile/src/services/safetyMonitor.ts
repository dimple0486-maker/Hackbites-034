/**
 * The phone's own safety check, run every minute (in the background too while the shift safety
 * service runs):
 *  - while the worker is on shift, sends a heartbeat to the server every 5 minutes (battery, charging,
 *    network, records waiting). The server raises a "no contact" alarm for supervisors and safety
 *    officers when the heartbeats stop;
 *  - checks for itself whether it can reach the server, whether the battery is low and whether an
 *    SOS is still waiting to be sent, and vibrates and shows an alarm on the phone if so.
 *
 * It reports what the phone can observe. It cannot test radios, site power or other equipment: those
 * report to the server themselves (see the backend's monitored devices).
 */
import * as Application from 'expo-application';
import * as Battery from 'expo-battery';
import * as Network from 'expo-network';
import { Vibration } from 'react-native';
import { create } from 'zustand';

import { ApiError } from '@/api/errors';
import { api, cacheKeys } from '@/api/operations';
import type { CurrentShiftOut, NetworkKind } from '@/api/types';
import { apiCache, outbox } from '@/database/repositories';
import {
  HEARTBEAT_INTERVAL_MS,
  selfCheck,
  worstStatus,
  type CheckItem,
  type CheckStatus,
} from '@/domain/safety';
import { effectiveShift, type EffectiveShift, type QueuedShiftEvent, type ShiftOutboxType } from '@/domain/shifts';
import { useConnectivity } from '@/services/connectivity';
import { useSession } from '@/store/session';

export type ServiceState = 'running' | 'stopped' | 'unavailable';

type MonitorState = {
  checkedAt: number | null;
  onShift: boolean;
  lastContactAt: number | null;
  lastHeartbeatAt: number | null;
  lastHeartbeatError: string | null;
  items: CheckItem[];
  status: CheckStatus;
  service: ServiceState;
  /** The worker pressed "I've seen this": no vibration until then (the alarm stays on screen). */
  silencedUntil: number;
};

const initial: MonitorState = {
  checkedAt: null,
  onShift: false,
  lastContactAt: null,
  lastHeartbeatAt: null,
  lastHeartbeatError: null,
  items: [],
  status: 'ok',
  service: 'stopped',
  silencedUntil: 0,
};

export const useSafetyMonitor = create<MonitorState>(() => ({ ...initial }));

export const CHECK_EVERY_MS = 60_000;
const SILENCE_MS = 15 * 60_000;
const REPEAT_ALARM_MS = 5 * 60_000;
const ALARM_PATTERN = [0, 700, 300, 700, 300, 700];

let lastVibrateAt = 0;
let lastAlarmKeys = '';
let inFlight: Promise<void> | null = null;
let notice: ((text: string) => void) | null = null;

/** The shift service shows the latest result in its notification. */
export function setServiceNotice(fn: ((text: string) => void) | null): void {
  notice = fn;
}

export function setServiceState(service: ServiceState): void {
  useSafetyMonitor.setState({ service });
}

/** The worker has seen the alarm: stop vibrating for 15 minutes. The checks carry on. */
export function silenceAlarm(now = Date.now()): void {
  useSafetyMonitor.setState({ silencedUntil: now + SILENCE_MS });
  Vibration.cancel();
}

const SHIFT_TYPES = new Set(['SHIFT_CHECK_IN', 'SHIFT_BREAK_STARTED', 'SHIFT_BREAK_ENDED', 'SHIFT_CHECK_OUT']);
const IN_FLIGHT = new Set(['PENDING', 'UPLOADING', 'RETRY_REQUIRED']);

/** Is the worker on shift, as far as this phone knows (saved server copy plus unsent shift events)? */
export async function shiftOnThisPhone(userId: string): Promise<EffectiveShift | null> {
  const saved = await apiCache.get<CurrentShiftOut>(userId, cacheKeys.currentShift);
  const queued: QueuedShiftEvent[] = (await outbox.unsynced(userId))
    .filter((r) => SHIFT_TYPES.has(r.event_type) && IN_FLIGHT.has(r.sync_status) && r.entity_id)
    .map((r) => ({ type: r.event_type as ShiftOutboxType, shiftId: r.entity_id!, siteId: r.site_id, recordedAt: r.device_recorded_at }));
  return effectiveShift(saved?.data.shift ?? null, queued);
}

function networkKind(type: Network.NetworkStateType | undefined): NetworkKind {
  if (type === Network.NetworkStateType.WIFI) return 'WIFI';
  if (type === Network.NetworkStateType.CELLULAR) return 'CELLULAR';
  if (type === undefined || type === Network.NetworkStateType.UNKNOWN || type === Network.NetworkStateType.NONE)
    return 'UNKNOWN';
  return 'OTHER';
}

async function readBattery(): Promise<{ level: number | null; charging: boolean | null }> {
  try {
    const s = await Battery.getPowerStateAsync();
    const level = typeof s.batteryLevel === 'number' && s.batteryLevel >= 0 ? s.batteryLevel : null;
    const charging =
      s.batteryState === Battery.BatteryState.CHARGING || s.batteryState === Battery.BatteryState.FULL
        ? true
        : s.batteryState === Battery.BatteryState.UNPLUGGED
          ? false
          : null;
    return { level, charging };
  } catch {
    return { level: null, charging: null };
  }
}

async function readNetwork(): Promise<{ connected: boolean | null; kind: NetworkKind }> {
  try {
    const n = await Network.getNetworkStateAsync();
    return { connected: n.isConnected ?? null, kind: networkKind(n.type) };
  } catch {
    return { connected: null, kind: 'UNKNOWN' };
  }
}

/** Run the check now. Only one at a time; extra calls join the running one. */
export function runSafetyCheck(opts: { forceHeartbeat?: boolean } = {}): Promise<void> {
  if (!inFlight) {
    inFlight = check(opts.forceHeartbeat ?? false).finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function check(forceHeartbeat: boolean): Promise<void> {
  const { status, userId } = useSession.getState();
  if (status !== 'signedIn' || !userId) {
    useSafetyMonitor.setState({ ...initial, service: useSafetyMonitor.getState().service });
    return;
  }
  const now = Date.now();
  const [shift, battery, network, unsent] = await Promise.all([
    shiftOnThisPhone(userId),
    readBattery(),
    readNetwork(),
    outbox.urgentCount(userId),
  ]);
  const st = useSafetyMonitor.getState();
  let { lastContactAt, lastHeartbeatAt, lastHeartbeatError } = st;

  if (shift && (forceHeartbeat || lastHeartbeatAt === null || now - lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS - 10_000)) {
    try {
      await api.heartbeat({
        shift_id: shift.id,
        battery_level: battery.level,
        charging: battery.charging,
        network: network.kind,
        pending_uploads: await outbox.sendableCount(userId),
        app_version: Application.nativeApplicationVersion ?? null,
        device_recorded_at: new Date(now).toISOString(),
      });
      lastHeartbeatAt = now; // a failed one is retried on the next check, a minute later
      lastContactAt = Date.now();
      lastHeartbeatError = null;
    } catch (e) {
      lastHeartbeatError = e instanceof ApiError ? e.message : 'The check-in could not be sent.';
    }
  }
  const reached = useConnectivity.getState().serverReachedAt;
  if (reached) lastContactAt = Math.max(lastContactAt ?? 0, Date.parse(reached));

  const items = selfCheck({
    now,
    onShift: !!shift,
    lastContactAt,
    networkConnected: network.connected,
    batteryLevel: battery.level,
    charging: battery.charging,
    unsentSafety: unsent,
    service: st.service,
  });
  const worst = worstStatus(items);
  useSafetyMonitor.setState({
    checkedAt: now,
    onShift: !!shift,
    lastContactAt,
    lastHeartbeatAt,
    lastHeartbeatError,
    items,
    status: worst,
  });
  alarmIfNeeded(items, now);
  notice?.(serviceText(items, worst));
}

function alarmIfNeeded(items: CheckItem[], now: number): void {
  const alarms = items.filter((i) => i.status === 'alarm');
  const keys = alarms.map((a) => a.key).join(',');
  if (alarms.length === 0) {
    lastAlarmKeys = '';
    return;
  }
  const isNew = keys !== lastAlarmKeys;
  lastAlarmKeys = keys;
  if (now < useSafetyMonitor.getState().silencedUntil && !isNew) return;
  if (isNew || now - lastVibrateAt >= REPEAT_ALARM_MS) {
    lastVibrateAt = now;
    Vibration.vibrate(ALARM_PATTERN);
  }
}

function serviceText(items: CheckItem[], worst: CheckStatus): string {
  const top = items.find((i) => i.status === worst);
  if (worst === 'ok' || !top) return 'On shift. Safety check-in every 5 minutes.';
  return `${worst === 'alarm' ? 'ALARM' : 'Warning'}: ${top.title}`;
}

/** Run the check every minute while the app is open. Returns a function that stops it. */
export function startSafetyMonitor(): () => void {
  void runSafetyCheck().catch(() => undefined);
  const timer = setInterval(() => void runSafetyCheck().catch(() => undefined), CHECK_EVERY_MS);
  return () => clearInterval(timer);
}

/** For tests only. */
export function __resetSafetyMonitorForTests(): void {
  useSafetyMonitor.setState({ ...initial });
  lastVibrateAt = 0;
  lastAlarmKeys = '';
  inFlight = null;
  notice = null;
}
