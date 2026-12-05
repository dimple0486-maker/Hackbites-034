/**
 * Session lifecycle: sign-in, token refresh, start-up restore (including offline start), sign-out.
 *
 * Rules:
 *  - Only one refresh runs at a time. The server rotates the refresh token on every use and treats
 *    an old one as stolen, so two parallel refreshes would sign the worker out.
 *  - A failure to REACH the server never signs the worker out; only the server saying the session
 *    is invalid does.
 *  - Signing out removes tokens and cached data but never the outbox of unsynced records.
 */
import { ApiError } from '@/api/errors';
import { rawRequest } from '@/api/http';
import { queryClient } from '@/api/queryClient';
import type { TokenPair, WorkerMe } from '@/api/types';
import { meta, profileCache } from '@/database/repositories';
import { deviceInfo } from '@/services/device';
import { useSession } from '@/store/session';
import { tokenStorage } from './tokenStorage';

const EXPIRY_MARGIN_MS = 30_000;

let access: { token: string; expiresAt: number } | null = null;
let refreshInFlight: Promise<string> | null = null;

function setAccess(t: TokenPair): void {
  access = { token: t.access_token, expiresAt: Date.parse(t.access_expires_at) };
}

/** The user id (JWT "sub") of an access token we just received from our own server. */
export function subjectOf(accessToken: string): string {
  const part = accessToken.split('.')[1];
  if (!part) throw new Error('Malformed access token');
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  const claims = JSON.parse(atob(b64)) as { sub?: unknown };
  if (typeof claims.sub !== 'string') throw new Error('Access token has no subject');
  return claims.sub;
}

function isSessionRejection(e: unknown): e is ApiError {
  return e instanceof ApiError && e.kind === 'http' && e.status === 401;
}

async function fetchMeWith(token: string): Promise<WorkerMe> {
  const me = await rawRequest<WorkerMe>('/worker/me', { headers: { Authorization: `Bearer ${token}` } });
  await profileCache.save(me);
  return me;
}

function applyProfile(me: WorkerMe): void {
  const s = useSession.getState();
  if (me.must_change_password) s.setPasswordChangeRequired(me.id);
  else s.setSignedIn(me.id, true);
  queryClient.setQueryData(['worker', 'me'], me);
}

// --- public API --------------------------------------------------------------------------------

export async function signIn(organisationCode: string, employeeId: string, password: string): Promise<void> {
  const tokens = await rawRequest<TokenPair>('/auth/login', {
    method: 'POST',
    body: { organisation_code: organisationCode, employee_id: employeeId, password, device: deviceInfo() },
  });
  const userId = subjectOf(tokens.access_token);
  await tokenStorage.save(tokens.refresh_token, userId);
  setAccess(tokens);
  await meta.set('last_org_code', organisationCode.trim().toUpperCase());
  await meta.set('last_employee_id', employeeId.trim().toUpperCase());
  applyProfile(await fetchMeWith(tokens.access_token));
}

export function refreshAccessToken(): Promise<string> {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function doRefresh(): Promise<string> {
  const stored = await tokenStorage.load();
  if (!stored) {
    await endSession('SESSION_INVALID');
    throw new ApiError({ kind: 'http', status: 401, code: 'SESSION_INVALID', message: 'Please sign in again.' });
  }
  try {
    const tokens = await rawRequest<TokenPair>('/auth/refresh', {
      method: 'POST',
      body: { refresh_token: stored.refreshToken },
    });
    // Persist the rotated token before anything else: the old one is now dead on the server.
    await tokenStorage.save(tokens.refresh_token, stored.userId);
    setAccess(tokens);
    useSession.getState().setVerified();
    return tokens.access_token;
  } catch (e) {
    if (isSessionRejection(e)) await endSession(e.code);
    throw e;
  }
}

export async function getAccessToken(): Promise<string> {
  if (access && access.expiresAt - Date.now() > EXPIRY_MARGIN_MS) return access.token;
  return refreshAccessToken();
}

/** Called once at start-up. Opens the app from the saved session, online or offline. */
export async function restoreSession(): Promise<void> {
  const s = useSession.getState();
  const stored = await tokenStorage.load();
  if (!stored) {
    s.setSignedOut(null);
    return;
  }
  const cached = await profileCache.load(stored.userId);
  try {
    const token = await refreshAccessToken();
    applyProfile(await fetchMeWith(token));
  } catch (e) {
    if (isSessionRejection(e)) return; // endSession already ran
    // Server unreachable or failing: continue with the saved profile if we have one.
    if (cached && !cached.profile.must_change_password) {
      // The saved copy is read from the local cache by useWorkerProfile, labelled with its age.
      s.setSignedIn(stored.userId, false);
    } else {
      // Nothing usable offline. Keep the saved session so the next attempt can still succeed.
      s.setSignedOut(cached ? 'PASSWORD_CHANGE_OFFLINE' : 'OFFLINE_NO_PROFILE');
    }
  }
}

/** Re-check a session that was opened offline, once the server is reachable again. */
export async function revalidateSession(): Promise<void> {
  const s = useSession.getState();
  if (s.status !== 'signedIn' || s.verifiedOnline) return;
  try {
    const token = await refreshAccessToken();
    applyProfile(await fetchMeWith(token));
  } catch {
    // Connectivity errors: stay in offline mode. Rejections: endSession already ran.
  }
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const token = await getAccessToken();
  await rawRequest('/auth/change-password', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: { current_password: currentPassword, new_password: newPassword },
  });
  applyProfile(await fetchMeWith(token));
}

/** Sign out. If the server cannot be reached, the device still forgets the session. */
export async function signOut(): Promise<void> {
  if (access) {
    try {
      await rawRequest('/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${access.token}` },
        timeoutMs: 5_000,
      });
    } catch {
      // Best effort. The server session expires on its own; this device no longer holds its token.
    }
  }
  await endSession('SIGNED_OUT');
}

/** Forget the session locally. Unsynced outbox records are kept for the next sign-in. */
export async function endSession(reason: string): Promise<void> {
  access = null;
  await tokenStorage.clear();
  await profileCache.clearAll().catch(() => undefined);
  queryClient.clear();
  useSession.getState().setSignedOut(reason);
}

/** For tests only. */
export function __resetForTests(): void {
  access = null;
  refreshInFlight = null;
}
