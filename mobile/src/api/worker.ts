import { profileCache } from '@/database/repositories';
import { apiRequest } from './client';
import type { SessionOut, WorkerMe } from './types';

export async function fetchMe(): Promise<WorkerMe> {
  const me = await apiRequest<WorkerMe>('/worker/me');
  await profileCache.save(me);
  return me;
}

export function fetchMySessions(): Promise<SessionOut[]> {
  return apiRequest<SessionOut[]>('/auth/sessions');
}
