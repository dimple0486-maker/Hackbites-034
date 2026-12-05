/**
 * Android foreground service that keeps the safety checks and uploads running while the worker is on
 * shift, even with the app in the background or the screen off. Android shows a permanent notification
 * while it runs ("NAVI-SYNC: on shift"); it stops at check-out or sign-out.
 *
 * Android can still stop it (battery savers on some phones, a force-stop, a restart), and it does not
 * run on iOS or in Expo Go. The Safety tab says when it is not running.
 */
import { PermissionsAndroid, Platform } from 'react-native';

import { syncNow } from '@/services/synchronization/syncEngine';
import { colors } from '@/theme';
import { CHECK_EVERY_MS, runSafetyCheck, setServiceNotice, setServiceState } from './safetyMonitor';

type BackgroundActions = typeof import('react-native-background-actions').default;

function module(): BackgroundActions | null {
  if (Platform.OS !== 'android') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-background-actions').default as BackgroundActions;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function loop(): Promise<void> {
  const bg = module();
  while (bg?.isRunning()) {
    await runSafetyCheck().catch(() => undefined);
    await syncNow().catch(() => undefined);
    await sleep(CHECK_EVERY_MS);
  }
}

async function askForNotifications(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
  try {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  } catch {
    // Without it the service still runs; its notification is just less visible.
  }
}

/** Start the service (call while the app is on screen: Android refuses to start it from the background). */
export async function startShiftService(): Promise<void> {
  const bg = module();
  if (!bg) {
    setServiceState('unavailable');
    return;
  }
  if (bg.isRunning()) {
    setServiceState('running');
    return;
  }
  await askForNotifications();
  try {
    await bg.start(loop, {
      taskName: 'NaviSyncShiftSafety',
      taskTitle: 'NAVI-SYNC: on shift',
      taskDesc: 'Safety check-in every 5 minutes.',
      taskIcon: { name: 'ic_launcher', type: 'mipmap' },
      color: colors.dangerSolid,
      linkingURI: 'navisync://safety',
      foregroundServiceType: ['specialUse'],
    });
    setServiceNotice((text) => {
      if (bg.isRunning()) void bg.updateNotification({ taskDesc: text }).catch(() => undefined);
    });
    bg.on('expiration', () => setServiceState('stopped'));
    bg.on('stopped', () => setServiceState('stopped'));
    setServiceState('running');
  } catch {
    // Native module missing (Expo Go, an old build) or Android refused: keep working in the foreground.
    setServiceState('unavailable');
  }
}

export async function stopShiftService(): Promise<void> {
  const bg = module();
  setServiceNotice(null);
  if (!bg) return;
  try {
    if (bg.isRunning()) await bg.stop();
    bg.removeAllListeners();
  } catch {
    // Already stopped.
  }
  setServiceState('stopped');
}
