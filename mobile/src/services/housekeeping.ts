/**
 * Keeps the phone's storage from growing without limit. Only records the server has confirmed (or the
 * worker removed) are deleted, 30 days later; their photos are freed with them. Anything still waiting,
 * failed or in conflict is never touched.
 */
import { File } from 'expo-file-system';

import { localFiles, outbox } from '@/database/repositories';

export const KEEP_DONE_FOR_MS = 30 * 24 * 60 * 60_000;
const RUN_AT_MOST_EVERY_MS = 6 * 60 * 60_000;
let lastRun = 0;

export async function pruneDevice(workerId: string, now: number = Date.now()): Promise<number> {
  if (now - lastRun < RUN_AT_MOST_EVERY_MS) return 0;
  lastRun = now;
  const photoIds = await outbox.prune(workerId, new Date(now - KEEP_DONE_FOR_MS).toISOString());
  for (const f of await localFiles.many(photoIds)) {
    try {
      const file = new File(f.path);
      if (file.exists) file.delete();
    } catch {
      // Already gone.
    }
    await localFiles.remove(f.id);
  }
  return photoIds.length;
}

/** For tests only. */
export function __resetHousekeepingForTests(): void {
  lastRun = 0;
}
