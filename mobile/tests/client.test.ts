import { apiRequest } from '@/api/client';
import { ApiError } from '@/api/errors';
import { rawRequest } from '@/api/http';
import { endSession, getAccessToken, refreshAccessToken } from '@/services/auth/session';
import { useSession } from '@/store/session';
import { http401, networkError } from './helpers';

jest.mock('@/api/http', () => ({ rawRequest: jest.fn() }));
jest.mock('@/services/auth/session', () => ({
  getAccessToken: jest.fn(),
  refreshAccessToken: jest.fn(),
  endSession: jest.fn(),
}));

const req = rawRequest as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  (getAccessToken as jest.Mock).mockResolvedValue('old');
  (refreshAccessToken as jest.Mock).mockResolvedValue('new');
  useSession.setState({ status: 'signedIn', userId: 'u1', verifiedOnline: true, signOutReason: null });
});

const authOf = (call: unknown[]) => (call[1] as { headers: Record<string, string> }).headers.Authorization;

it('refreshes once and retries when the access token has expired', async () => {
  req.mockRejectedValueOnce(http401('TOKEN_EXPIRED')).mockResolvedValueOnce({ ok: true });
  await expect(apiRequest('/worker/me')).resolves.toEqual({ ok: true });
  expect(authOf(req.mock.calls[0])).toBe('Bearer old');
  expect(authOf(req.mock.calls[1])).toBe('Bearer new');
  expect(endSession).not.toHaveBeenCalled();
});

it('ends the session when the server rejects it', async () => {
  req.mockRejectedValue(http401('SESSION_REVOKED'));
  await expect(apiRequest('/worker/me')).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  expect(endSession).toHaveBeenCalledWith('SESSION_REVOKED');
});

it('moves to the password change screen when the server requires it', async () => {
  req.mockRejectedValue(
    new ApiError({ kind: 'http', status: 403, code: 'PASSWORD_CHANGE_REQUIRED', message: 'change it' }),
  );
  await expect(apiRequest('/x')).rejects.toBeInstanceOf(ApiError);
  expect(useSession.getState().status).toBe('passwordChangeRequired');
});

it('never signs out because of a connectivity failure', async () => {
  req.mockRejectedValue(networkError());
  await expect(apiRequest('/x')).rejects.toMatchObject({ kind: 'network' });
  expect(endSession).not.toHaveBeenCalled();
  expect(useSession.getState().status).toBe('signedIn');
});
