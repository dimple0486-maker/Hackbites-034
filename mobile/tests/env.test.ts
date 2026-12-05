import { parseApiUrl } from '@/config/env';

describe('parseApiUrl', () => {
  it('refuses a missing address instead of guessing one', () => {
    expect(parseApiUrl(undefined, true)).toEqual({ ok: false, problem: expect.stringContaining('not configured') });
    expect(parseApiUrl('  ', true).ok).toBe(false);
  });

  it('rejects malformed URLs', () => {
    expect(parseApiUrl('not a url', true).ok).toBe(false);
  });

  it('allows plain http only in development builds', () => {
    expect(parseApiUrl('http://192.168.1.10:8000', true)).toEqual({
      ok: true,
      baseUrl: 'http://192.168.1.10:8000/api/v1',
    });
    expect(parseApiUrl('http://192.168.1.10:8000', false)).toEqual({
      ok: false,
      problem: expect.stringContaining('HTTPS'),
    });
  });

  it('accepts https with a path prefix and trailing slash', () => {
    expect(parseApiUrl('https://ops.example.org/navisync/', false)).toEqual({
      ok: true,
      baseUrl: 'https://ops.example.org/navisync/api/v1',
    });
  });

  it('rejects other schemes', () => {
    expect(parseApiUrl('ftp://ops.example.org', true).ok).toBe(false);
  });
});
