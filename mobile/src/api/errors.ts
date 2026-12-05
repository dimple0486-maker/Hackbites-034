/**
 * Every failed request becomes an ApiError with a kind the UI can act on:
 *  - config:  the app has no valid server address
 *  - network: the request never reached the server (offline, DNS, refused)
 *  - timeout: no answer in time (common underground: connected but unusable)
 *  - http:    the server answered with an error ({error: {code, message, fields}})
 */
export type ApiErrorKind = 'config' | 'network' | 'timeout' | 'http';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly code: string;
  readonly fields: Record<string, string[]>;

  constructor(opts: {
    kind: ApiErrorKind;
    message: string;
    status?: number | null;
    code?: string;
    fields?: Record<string, string[]>;
  }) {
    super(opts.message);
    this.name = 'ApiError';
    this.kind = opts.kind;
    this.status = opts.status ?? null;
    this.code = opts.code ?? opts.kind.toUpperCase();
    this.fields = opts.fields ?? {};
  }

  /** True when the server could not be reached at all, i.e. local data should be used instead. */
  get isConnectivity(): boolean {
    return this.kind === 'network' || this.kind === 'timeout';
  }
}

export const CONNECTIVITY_MESSAGE =
  'Unable to connect to the operations server. Your locally saved records remain available.';

/** Build an ApiError from a non-2xx response body (which may not be JSON, e.g. from a proxy). */
export function errorFromResponse(status: number, body: unknown): ApiError {
  const err = (body as { error?: { code?: unknown; message?: unknown; fields?: unknown } } | null)?.error;
  if (err && typeof err.code === 'string' && typeof err.message === 'string') {
    const fields =
      err.fields && typeof err.fields === 'object' ? (err.fields as Record<string, string[]>) : undefined;
    return new ApiError({ kind: 'http', status, code: err.code, message: err.message, fields });
  }
  const message =
    status >= 500
      ? 'The operations server had a problem. Please try again shortly.'
      : `The operations server returned an unexpected response (${status}).`;
  return new ApiError({ kind: 'http', status, code: `HTTP_${status}`, message });
}

export function messageFor(error: unknown): string {
  if (error instanceof ApiError) return error.isConnectivity ? CONNECTIVITY_MESSAGE : error.message;
  return 'Something went wrong. Please try again.';
}
