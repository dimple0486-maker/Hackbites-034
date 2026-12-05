import { ApiError } from '@/api/errors';
import { cachedFetch, saveConfirmedWorkOrder } from '@/api/operations';
import { apiCache } from '@/database/repositories';
import { networkError } from './helpers';

jest.mock('@/api/client', () => ({ apiRequest: jest.fn() }));
jest.mock('@/database/repositories', () => ({ apiCache: { get: jest.fn(), set: jest.fn() } }));

const cache = apiCache as jest.Mocked<typeof apiCache>;

beforeEach(() => jest.clearAllMocks());

it('saves what the server sends', async () => {
  const r = await cachedFetch('u1', 'k', async () => ({ n: 1 }));
  expect(r).toMatchObject({ data: { n: 1 }, fromCache: false });
  expect(cache.set).toHaveBeenCalledWith('u1', 'k', { n: 1 }, r.fetchedAt);
});

it('falls back to the saved copy, marked as such with its original time, when the server cannot be reached', async () => {
  cache.get.mockResolvedValue({ data: { n: 1 }, fetchedAt: '2026-12-04T10:00:00Z' });
  const r = await cachedFetch('u1', 'k', () => Promise.reject(networkError()));
  expect(r).toEqual({ data: { n: 1 }, fetchedAt: '2026-12-04T10:00:00Z', fromCache: true });
});

it('fails honestly when nothing has been saved', async () => {
  cache.get.mockResolvedValue(null);
  await expect(cachedFetch('u1', 'k', () => Promise.reject(networkError()))).rejects.toMatchObject({ kind: 'network' });
});

it('does not hide a refusal from the server behind an old copy', async () => {
  cache.get.mockResolvedValue({ data: { n: 1 }, fetchedAt: 'x' });
  const notFound = new ApiError({ kind: 'http', status: 404, code: 'NOT_FOUND', message: 'gone' });
  await expect(cachedFetch('u1', 'k', () => Promise.reject(notFound))).rejects.toBe(notFound);
  expect(cache.get).not.toHaveBeenCalled();
});

it('moves a confirmed work order between the saved lists', async () => {
  const wo = { id: 'w1', status: 'SUBMITTED_FOR_REVIEW', events: [] } as never;
  cache.get.mockImplementation(async (_u, key) => {
    if (key === 'wo.list.open') return { data: [{ id: 'w1', status: 'IN_PROGRESS' }, { id: 'w2' }], fetchedAt: 't-open' };
    if (key === 'wo.list.review') return { data: [], fetchedAt: 't-review' };
    return null;
  });
  await saveConfirmedWorkOrder('u1', wo);
  expect(cache.set).toHaveBeenCalledWith('u1', 'wo.list.open', [{ id: 'w2' }], 't-open');
  expect(cache.set).toHaveBeenCalledWith('u1', 'wo.list.review', [{ id: 'w1', status: 'SUBMITTED_FOR_REVIEW' }], 't-review');
});
