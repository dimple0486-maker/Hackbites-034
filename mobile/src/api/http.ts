import { apiConfig, REQUEST_TIMEOUT_MS } from '@/config/env';
import { ApiError, errorFromResponse } from './errors';

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
};

/** One HTTP request with timeout and uniform errors. Knows nothing about authentication. */
export async function rawRequest<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  if (!apiConfig.ok) throw new ApiError({ kind: 'config', message: apiConfig.problem });

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onOuterAbort);

  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${apiConfig.baseUrl}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        // Multipart bodies set their own Content-Type (with the boundary).
        ...(opts.body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
        ...opts.headers,
      },
      body: isForm ? (opts.body as FormData) : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
  } catch (e) {
    if (timedOut) {
      throw new ApiError({ kind: 'timeout', message: 'The operations server did not respond in time.' });
    }
    if (opts.signal?.aborted) throw e;
    throw new ApiError({ kind: 'network', message: 'The operations server could not be reached.' });
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onOuterAbort);
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!res.ok) throw errorFromResponse(res.status, body);
  return body as T;
}
