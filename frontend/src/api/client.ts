/**
 * Minimal fetch wrapper for the backend API.
 *
 * - Access token is kept in memory only (never localStorage / sessionStorage).
 * - Refresh uses the HttpOnly cookie (path /api/v1/auth) and requires X-Requested-With (CSRF guard).
 * - On 401: one refresh attempt (shared between concurrent requests), then one retry; otherwise the
 *   auth-failure handler is called (the app goes back to the login page).
 * - Errors are normalised from the backend envelope {code, message, request_id, details}.
 */
import type { ApiErrorBody, TokenOut } from '../types/api';

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, requestId: string | null = null, details: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

let accessToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;
let authFailureHandler: (() => void) | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function onAuthFailure(handler: (() => void) | null): void {
  authFailureHandler = handler;
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  query?: Query;
  /** JSON body (serialised automatically). */
  body?: unknown;
  /** Multipart body; mutually exclusive with `body`. */
  form?: FormData;
  headers?: Record<string, string>;
  /** Attach the bearer token and handle 401 with refresh (default true). */
  auth?: boolean;
  signal?: AbortSignal;
}

const NETWORK_MSG = 'Không kết nối được máy chủ, kiểm tra mạng và thử lại';

export function buildUrl(path: string, query?: Query): string {
  const qs = new URLSearchParams();
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      qs.append(k, String(v));
    }
  }
  const s = qs.toString();
  return `${API_BASE}${path}${s ? `?${s}` : ''}`;
}

function isEnvelope(x: unknown): x is ApiErrorBody {
  return typeof x === 'object' && x !== null && 'code' in x && 'message' in x;
}

export async function parseError(res: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    const text = await res.text();
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const headerRid = res.headers?.get?.('X-Request-ID') ?? null;
  if (isEnvelope(body)) {
    return new ApiError(
      res.status,
      String(body.code),
      String(body.message),
      body.request_id ?? headerRid,
      body.details ?? null,
    );
  }
  const fallback =
    res.status === 502 || res.status === 503 || res.status === 504
      ? 'Máy chủ tạm thời không phản hồi, vui lòng thử lại sau'
      : `Lỗi máy chủ (HTTP ${res.status})`;
  return new ApiError(res.status, 'http_error', fallback, headerRid, null);
}

function isAbort(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AbortError';
}

async function doFetch(path: string, opts: RequestOptions, withAuth: boolean): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) };
  let body: BodyInit | undefined;
  if (opts.form) {
    body = opts.form;
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  if (withAuth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  try {
    return await fetch(buildUrl(path, opts.query), {
      method: opts.method ?? 'GET',
      headers,
      body,
      credentials: 'same-origin',
      signal: opts.signal,
    });
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ApiError(0, 'network_error', NETWORK_MSG);
  }
}

/** Exchange the HttpOnly refresh cookie for a new access token. Concurrent callers share one request. */
export function refreshAccessToken(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' },
        });
        if (!res.ok) {
          accessToken = null;
          return false;
        }
        const data = (await res.json()) as TokenOut;
        accessToken = data.access_token;
        return true;
      } catch {
        accessToken = null;
        return false;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

/** Perform a request with bearer auth and one refresh+retry on 401; returns the raw OK response. */
async function send(path: string, opts: RequestOptions): Promise<Response> {
  const withAuth = opts.auth !== false;
  let res = await doFetch(path, opts, withAuth);
  if (res.status === 401 && withAuth) {
    const ok = await refreshAccessToken();
    if (ok) {
      res = await doFetch(path, opts, withAuth);
    }
    if (res.status === 401) {
      accessToken = null;
      const err = await parseError(res);
      authFailureHandler?.();
      throw err;
    }
  }
  if (!res.ok) throw await parseError(res);
  return res;
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await send(path, opts);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Authenticated binary download (e.g. banner images), returned as a Blob. */
export async function requestBlob(path: string, opts: RequestOptions = {}): Promise<Blob> {
  const res = await send(path, { ...opts, headers: { Accept: '*/*', ...(opts.headers ?? {}) } });
  return res.blob();
}

export async function login(email: string, password: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    throw new ApiError(0, 'network_error', NETWORK_MSG);
  }
  if (!res.ok) throw await parseError(res);
  const data = (await res.json()) as TokenOut;
  accessToken = data.access_token;
}

export async function logout(): Promise<void> {
  try {
    await fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
  } catch {
    // Ignore network errors: the in-memory token is dropped regardless.
  } finally {
    accessToken = null;
  }
}

/** Map validation details to {field: message} for inline form errors. */
export function fieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!(err instanceof ApiError) || !Array.isArray(err.details)) return out;
  for (const d of err.details as unknown[]) {
    if (typeof d !== 'object' || d === null) continue;
    const rec = d as Record<string, unknown>;
    let field: string | undefined;
    if (typeof rec.field === 'string') field = rec.field;
    else if (Array.isArray(rec.loc)) {
      const loc = rec.loc.filter((x) => x !== 'body' && x !== 'query');
      if (loc.length) field = String(loc[0]);
    }
    const msg = typeof rec.message === 'string' ? rec.message : typeof rec.msg === 'string' ? rec.msg : undefined;
    if (field && msg && !out[field]) out[field] = msg;
  }
  return out;
}
