import { endSession, getAccessToken, refreshAccessToken } from '@/services/auth/session';
import { useSession } from '@/store/session';
import { ApiError } from './errors';
import { rawRequest, type RequestOptions } from './http';

/** Authenticated request: attaches the access token, refreshes once on expiry, ends the session if rejected. */
export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const send = (token: string) =>
    rawRequest<T>(path, { ...opts, headers: { ...opts.headers, Authorization: `Bearer ${token}` } });

  try {
    return await send(await getAccessToken());
  } catch (e) {
    if (!(e instanceof ApiError) || e.kind !== 'http') throw e;
    if (e.status === 401 && e.code === 'TOKEN_EXPIRED') {
      return send(await refreshAccessToken());
    }
    if (e.status === 401) {
      await endSession(e.code);
    } else if (e.status === 403 && e.code === 'PASSWORD_CHANGE_REQUIRED') {
      const { userId, setPasswordChangeRequired } = useSession.getState();
      if (userId) setPasswordChangeRequired(userId);
    }
    throw e;
  }
}
