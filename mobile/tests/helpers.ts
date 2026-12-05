/** Test-only helpers. Nothing here is ever bundled into the app. */
import { ApiError } from '@/api/errors';

const b64url = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function fakeJwt(sub: string): string {
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub, typ: 'access' })}.signature`;
}

export function tokenPair(sub: string, n = 1, mustChange = false) {
  return {
    token_type: 'bearer',
    access_token: fakeJwt(sub) + n,
    access_expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    refresh_token: `session-id.refresh-${n}`,
    refresh_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    session_id: 'session-id',
    must_change_password: mustChange,
  };
}

export const http401 = (code: string) => new ApiError({ kind: 'http', status: 401, code, message: code });
export const networkError = () => new ApiError({ kind: 'network', message: 'unreachable' });

export function profile(id: string, mustChange = false) {
  return {
    id,
    employee_id: 'T-1',
    full_name: 'Test Person',
    job_title: null,
    role: 'WORKER',
    status: 'ACTIVE',
    must_change_password: mustChange,
    organisation: { id: 'o', code: 'TEST', name: 'Test organisation' },
    department: null,
    team: null,
    supervisor: null,
    sites: [],
    zones: [],
    permissions: [],
    server_time: new Date().toISOString(),
  };
}
