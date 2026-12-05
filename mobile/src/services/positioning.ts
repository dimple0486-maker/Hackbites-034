/**
 * Where the worker is, as far as the phone honestly knows.
 *
 *  - GPS: only when the worker asks (foreground, one reading). Never in the background, never sent
 *    to the server unless the worker attaches it to a report.
 *  - Checkpoint: scanning a printed checkpoint code. The scan is checked on the phone against the
 *    downloaded list, saved to the outbox, and sent to the server when it can be reached.
 *  - No source: no position. Nothing is guessed.
 */
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import * as Location from 'expo-location';
import { create } from 'zustand';

import { queryClient } from '@/api/queryClient';
import type { CheckpointOut, CheckpointScanIn, SiteMapBundle } from '@/api/types';
import { meta, outbox } from '@/database/repositories';
import { CHECKPOINT_ACCURACY_M, parseCheckpointCode, type Fix } from '@/domain/geo';
import { syncNow } from '@/services/synchronization/syncEngine';
import { useSession } from '@/store/session';

// The position belongs to the worker who obtained it; another person signing in on this phone never sees it.
type PositionState = { fix: Fix | null; owner: string | null; setFix: (f: Fix | null) => void };
export const usePosition = create<PositionState>((set) => ({
  fix: null,
  owner: null,
  setFix: (fix) => set({ fix, owner: useSession.getState().userId }),
}));

/** The signed-in worker's current position, or null. */
export function useCurrentFix(): Fix | null {
  const userId = useSession((s) => s.userId);
  return usePosition((s) => (s.owner && s.owner === userId ? s.fix : null));
}

function requireUser(): string {
  const { userId, status } = useSession.getState();
  if (!userId || status !== 'signedIn') throw new Error('Not signed in.');
  return userId;
}

/** Restore the last checkpoint position after the app restarts (it is shown with its age). */
export async function restoreLastFix(): Promise<void> {
  const userId = useSession.getState().userId;
  const state = usePosition.getState();
  if (!userId || (state.fix && state.owner === userId)) return;
  state.setFix(null);
  const raw = await meta.get(`last_fix:${userId}`);
  if (raw) usePosition.getState().setFix(JSON.parse(raw) as Fix);
}

// --- consent and GPS ---------------------------------------------------------------------------

export async function hasLocationConsent(): Promise<boolean> {
  return (await meta.get(`location_consent:${requireUser()}`)) === 'yes';
}

export async function giveLocationConsent(): Promise<void> {
  await meta.set(`location_consent:${requireUser()}`, 'yes');
}

export type GpsResult =
  | { kind: 'fix'; fix: Fix }
  | { kind: 'denied' }
  | { kind: 'off' }
  | { kind: 'failed'; message: string };

/** One GPS reading, on request. Indoors and underground this usually fails or is inaccurate. */
export async function readGps(): Promise<GpsResult> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') return { kind: 'denied' };
  if (!(await Location.hasServicesEnabledAsync())) return { kind: 'off' };
  try {
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 30_000)),
    ]);
    if (pos.coords.accuracy == null) return { kind: 'failed', message: 'The phone did not report how accurate the reading is.' };
    const fix: Fix = {
      source: 'GPS',
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracyM: pos.coords.accuracy,
      recordedAt: new Date(pos.timestamp).toISOString(),
    };
    usePosition.getState().setFix(fix);
    return { kind: 'fix', fix };
  } catch {
    return { kind: 'failed', message: 'No GPS reading within 30 seconds. GPS does not work indoors or underground.' };
  }
}

// --- checkpoints -------------------------------------------------------------------------------

export type ScanCheck =
  | { ok: true; checkpoint: CheckpointOut; token: string; siteId: string; siteName: string }
  | { ok: false; title: string; message: string };

/**
 * Check a scanned code against the downloaded checkpoint lists. The phone holds only a hash of each
 * code, so it can recognise genuine codes offline; the server checks again when the scan arrives.
 */
export async function checkScannedCode(text: string, bundles: SiteMapBundle[]): Promise<ScanCheck> {
  const parsed = parseCheckpointCode(text);
  if (!parsed) return { ok: false, title: 'Not a checkpoint code', message: 'This QR code is not a NAVI-SYNC checkpoint.' };
  for (const b of bundles) {
    const cp = b.checkpoints.find((c) => c.id.toLowerCase() === parsed.checkpointId);
    if (!cp) continue;
    const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, parsed.token);
    if (hash !== cp.token_sha256) {
      return {
        ok: false,
        title: 'Code no longer valid',
        message: `This label for ${cp.code} has been replaced, or the list on this phone is out of date. Report the label to your supervisor.`,
      };
    }
    return { ok: true, checkpoint: cp, token: parsed.token, siteId: b.site.id, siteName: b.site.name };
  }
  return {
    ok: false,
    title: 'Checkpoint not recognised',
    message: 'It is not in the checkpoint lists on this phone. It may belong to a site you are not assigned to, have been withdrawn, or be newer than your last download.',
  };
}

/** Save the scan to the outbox (sent when the server can be reached) and use it as the current position. */
export async function recordCheckpointScan(check: Extract<ScanCheck, { ok: true }>): Promise<Fix> {
  const workerId = requireUser();
  const id = randomUUID();
  const recordedAt = new Date().toISOString();
  const payload: CheckpointScanIn = {
    id,
    checkpoint_id: check.checkpoint.id,
    token: check.token,
    device_recorded_at: recordedAt,
  };
  await outbox.enqueue({
    id,
    workerId,
    siteId: check.siteId,
    entityId: check.checkpoint.id,
    eventType: 'CHECKPOINT_SCANNED',
    payload,
    deviceRecordedAt: recordedAt,
  });
  const fix: Fix = {
    source: 'CHECKPOINT',
    latitude: check.checkpoint.latitude,
    longitude: check.checkpoint.longitude,
    accuracyM: CHECKPOINT_ACCURACY_M,
    recordedAt,
    checkpointId: check.checkpoint.id,
    label: `${check.checkpoint.code} · ${check.checkpoint.name}`,
  };
  usePosition.getState().setFix(fix);
  await meta.set(`last_fix:${workerId}`, JSON.stringify(fix));
  await queryClient.invalidateQueries({ queryKey: ['local'] });
  void syncNow();
  return fix;
}
