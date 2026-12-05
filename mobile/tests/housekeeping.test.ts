import { localFiles, outbox } from '@/database/repositories';
import { __resetHousekeepingForTests, KEEP_DONE_FOR_MS, pruneDevice } from '@/services/housekeeping';

const deleted: string[] = [];
jest.mock('expo-file-system', () => ({
  File: jest.fn().mockImplementation((path: string) => ({ exists: true, delete: () => deleted.push(path) })),
}));
jest.mock('@/database/repositories', () => ({
  outbox: { prune: jest.fn() },
  localFiles: { many: jest.fn(), remove: jest.fn() },
}));

const ob = outbox as jest.Mocked<typeof outbox>;
const lf = localFiles as jest.Mocked<typeof localFiles>;

beforeEach(() => {
  jest.clearAllMocks();
  deleted.length = 0;
  __resetHousekeepingForTests();
});

it('removes only records finished more than 30 days ago, and frees their uploaded photos', async () => {
  const now = Date.parse('2026-12-05T12:00:00Z');
  ob.prune.mockResolvedValue(['p1']);
  lf.many.mockResolvedValue([{ id: 'p1', path: 'file:///evidence/p1.jpg' } as never]);
  await expect(pruneDevice('u1', now)).resolves.toBe(1);
  expect(ob.prune).toHaveBeenCalledWith('u1', new Date(now - KEEP_DONE_FOR_MS).toISOString());
  expect(deleted).toEqual(['file:///evidence/p1.jpg']);
  expect(lf.remove).toHaveBeenCalledWith('p1');
});

it('runs at most every few hours', async () => {
  ob.prune.mockResolvedValue([]);
  lf.many.mockResolvedValue([]);
  const now = Date.parse('2026-12-05T12:00:00Z');
  await pruneDevice('u1', now);
  await pruneDevice('u1', now + 60_000);
  expect(ob.prune).toHaveBeenCalledTimes(1);
});
