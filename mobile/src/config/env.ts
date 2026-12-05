/**
 * Build-time configuration. EXPO_PUBLIC_* values are inlined into the bundle (static access only).
 * No server address is hard-coded: if it is missing or unsafe the app shows a configuration error.
 */

export type ApiConfig = { ok: true; baseUrl: string } | { ok: false; problem: string };

export function parseApiUrl(raw: string | undefined, isDev: boolean): ApiConfig {
  if (!raw || !raw.trim()) {
    return { ok: false, problem: 'The operations server address (EXPO_PUBLIC_API_URL) is not configured in this build.' };
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, problem: 'The configured operations server address is not a valid URL.' };
  }
  if (url.protocol !== 'https:' && !(isDev && url.protocol === 'http:')) {
    return { ok: false, problem: 'Release builds must connect to the operations server over HTTPS.' };
  }
  return { ok: true, baseUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}/api/v1` };
}

export const apiConfig: ApiConfig = parseApiUrl(process.env.EXPO_PUBLIC_API_URL, __DEV__);

export const REQUEST_TIMEOUT_MS = 15_000;
