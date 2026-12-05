import { ApiError, CONNECTIVITY_MESSAGE, messageFor } from '@/api/errors';
import { rawRequest } from '@/api/http';

jest.mock('@/config/env', () => ({
  apiConfig: { ok: true, baseUrl: 'https://api.test/api/v1' },
  REQUEST_TIMEOUT_MS: 15000,
}));

const fetchMock = jest.fn();
globalThis.fetch = fetchMock as unknown as typeof fetch;

const reply = (status: number, body?: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
});

beforeEach(() => fetchMock.mockReset());

it('sends JSON to the configured base URL and returns the body', async () => {
  fetchMock.mockResolvedValue(reply(200, { hello: 'world' }));
  await expect(rawRequest('/thing', { method: 'POST', body: { a: 1 } })).resolves.toEqual({ hello: 'world' });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.test/api/v1/thing');
  expect(init.method).toBe('POST');
  expect(init.body).toBe('{"a":1}');
  expect(init.headers['Content-Type']).toBe('application/json');
});

it('returns undefined for 204', async () => {
  fetchMock.mockResolvedValue(reply(204));
  await expect(rawRequest('/x')).resolves.toBeUndefined();
});

it('turns the server error format into an ApiError with code and fields', async () => {
  fetchMock.mockResolvedValue(
    reply(400, { error: { code: 'VALIDATION_ERROR', message: 'Check fields', fields: { a: ['bad'] } } }),
  );
  const err = await rawRequest<never>('/x').catch((e: ApiError) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({ kind: 'http', status: 400, code: 'VALIDATION_ERROR', fields: { a: ['bad'] } });
});

it('handles non-JSON error bodies (e.g. a proxy page)', async () => {
  fetchMock.mockResolvedValue(reply(502, '<html>Bad gateway</html>'));
  const err = await rawRequest<never>('/x').catch((e: ApiError) => e);
  expect(err).toMatchObject({ kind: 'http', status: 502, code: 'HTTP_502' });
});

it('reports a network failure as connectivity, with the honest offline message', async () => {
  fetchMock.mockRejectedValue(new TypeError('Network request failed'));
  const err = await rawRequest<never>('/x').catch((e: ApiError) => e);
  expect(err).toMatchObject({ kind: 'network' });
  expect(err.isConnectivity).toBe(true);
  expect(messageFor(err)).toBe(CONNECTIVITY_MESSAGE);
});

it('times out a request that never answers', async () => {
  fetchMock.mockImplementation(
    (_url: string, init: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))),
  );
  const err = await rawRequest<never>('/x', { timeoutMs: 20 }).catch((e: ApiError) => e);
  expect(err).toMatchObject({ kind: 'timeout' });
  expect(err.isConnectivity).toBe(true);
});
