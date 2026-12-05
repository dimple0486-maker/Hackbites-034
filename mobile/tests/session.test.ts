import { rawRequest } from '@/api/http';
import { profileCache } from '@/database/repositories';
import {
  __resetForTests,
  getAccessToken,
  restoreSession,
  signIn,
  signOut,
  subjectOf,
} from '@/services/auth/session';
import { tokenStorage } from '@/services/auth/tokenStorage';
import { useSession } from '@/store/session';
import { fakeJwt, http401, networkError, profile, tokenPair } from './helpers';

jest.mock('@/api/http', () => ({ rawRequest: jest.fn() }));
jest.mock('@/api/queryClient', () => ({ queryClient: { clear: jest.fn(), setQueryData: jest.fn() } }));
jest.mock('@/services/device', () => ({ deviceInfo: () => ({ platform: 'android' }) }));
jest.mock('@/services/auth/tokenStorage', () => ({
  tokenStorage: { save: jest.fn(), load: jest.fn(), clear: jest.fn() },
}));
jest.mock('@/database/repositories', () => ({
  meta: { get: jest.fn(), set: jest.fn() },
  profileCache: { save: jest.fn(), load: jest.fn(), clearAll: jest.fn().mockResolvedValue(undefined) },
}));

const req = rawRequest as jest.Mock;
const storage = tokenStorage as jest.Mocked<typeof tokenStorage>;
const cache = profileCache as jest.Mocked<typeof profileCache>;

beforeEach(() => {
  jest.clearAllMocks();
  __resetForTests();
  useSession.setState({ status: 'loading', userId: null, verifiedOnline: false, signOutReason: null });
  storage.load.mockResolvedValue({ refreshToken: 'session-id.refresh-0', userId: 'u1' });
  cache.load.mockResolvedValue(null);
});

/** Route mocked requests by path. */
function server(routes: Record<string, () => unknown>) {
  req.mockImplementation(async (path: string) => {
    const handler = routes[path];
    if (!handler) throw new Error(`unexpected request ${path}`);
    return handler();
  });
}

it('reads the user id from the access token', () => {
  expect(subjectOf(fakeJwt('abc-123'))).toBe('abc-123');
  expect(() => subjectOf('garbage')).toThrow();
});

it('runs only one refresh for concurrent callers (rotating tokens must not race)', async () => {
  let resolve!: (v: unknown) => void;
  req.mockImplementation(() => new Promise((r) => (resolve = r)));
  const a = getAccessToken();
  const b = getAccessToken();
  // The request is sent after the stored token is read; wait for it.
  while (req.mock.calls.length === 0) await new Promise((r) => setTimeout(r, 0));
  resolve(tokenPair('u1', 7));
  const [ta, tb] = await Promise.all([a, b]);
  expect(ta).toBe(tb);
  expect(req).toHaveBeenCalledTimes(1);
  expect(storage.save).toHaveBeenCalledWith('session-id.refresh-7', 'u1');
  // A valid token in memory means no further refresh.
  await getAccessToken();
  expect(req).toHaveBeenCalledTimes(1);
});

it('ends the session when the server rejects the refresh token', async () => {
  server({ '/auth/refresh': () => Promise.reject(http401('SESSION_REVOKED')) });
  await expect(getAccessToken()).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  expect(storage.clear).toHaveBeenCalled();
  expect(cache.clearAll).toHaveBeenCalled();
  expect(useSession.getState()).toMatchObject({ status: 'signedOut', signOutReason: 'SESSION_REVOKED' });
});

it('restores online and routes to the password change when required', async () => {
  server({
    '/auth/refresh': () => tokenPair('u1', 2),
    '/worker/me': () => profile('u1', true),
  });
  await restoreSession();
  expect(useSession.getState()).toMatchObject({ status: 'passwordChangeRequired', userId: 'u1' });
  expect(cache.save).toHaveBeenCalled();
});

it('opens offline from the saved profile without signing the worker out', async () => {
  server({ '/auth/refresh': () => Promise.reject(networkError()) });
  cache.load.mockResolvedValue({ profile: profile('u1') as never, fetchedAt: '2026-12-01T00:00:00Z' });
  await restoreSession();
  expect(useSession.getState()).toMatchObject({ status: 'signedIn', userId: 'u1', verifiedOnline: false });
  expect(storage.clear).not.toHaveBeenCalled();
});

it('asks for a connection when offline with nothing saved, but keeps the session for later', async () => {
  server({ '/auth/refresh': () => Promise.reject(networkError()) });
  await restoreSession();
  expect(useSession.getState()).toMatchObject({ status: 'signedOut', signOutReason: 'OFFLINE_NO_PROFILE' });
  expect(storage.clear).not.toHaveBeenCalled();
});

it('shows the login screen when nothing is saved', async () => {
  storage.load.mockResolvedValue(null);
  await restoreSession();
  expect(useSession.getState()).toMatchObject({ status: 'signedOut', signOutReason: null });
  expect(req).not.toHaveBeenCalled();
});

it('signs in, stores the refresh token under the right user, and loads the profile', async () => {
  server({
    '/auth/login': () => tokenPair('u9', 1),
    '/worker/me': () => profile('u9'),
  });
  await signIn('test', 't-1', 'pw');
  expect(storage.save).toHaveBeenCalledWith('session-id.refresh-1', 'u9');
  expect(useSession.getState()).toMatchObject({ status: 'signedIn', userId: 'u9', verifiedOnline: true });
});

it('signs out locally even when the server cannot be told', async () => {
  server({
    '/auth/login': () => tokenPair('u9', 1),
    '/worker/me': () => profile('u9'),
    '/auth/logout': () => Promise.reject(networkError()),
  });
  await signIn('test', 't-1', 'pw');
  await signOut();
  expect(storage.clear).toHaveBeenCalled();
  expect(useSession.getState()).toMatchObject({ status: 'signedOut', signOutReason: 'SIGNED_OUT' });
});
