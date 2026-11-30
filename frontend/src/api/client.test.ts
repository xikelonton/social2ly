import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  buildUrl,
  fieldErrors,
  getAccessToken,
  login,
  onAuthFailure,
  refreshAccessToken,
  request,
  setAccessToken,
} from './client';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function headerOf(call: unknown[] | undefined, name: string): string | undefined {
  const init = (call?.[1] ?? {}) as RequestInit;
  return (init.headers as Record<string, string> | undefined)?.[name];
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  setAccessToken(null);
  onAuthFailure(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('request()', () => {
  it('sends the in-memory access token as a Bearer header', async () => {
    setAccessToken('tok-1');
    fetchMock.mockResolvedValueOnce(json({ id: 1 }));
    const res = await request<{ id: number }>('/me');
    expect(res).toEqual({ id: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/me');
    expect(headerOf(fetchMock.mock.calls[0], 'Authorization')).toBe('Bearer tok-1');
  });

  it('never stores the token in web storage', async () => {
    fetchMock.mockResolvedValueOnce(json({ access_token: 'abc', expires_in: 900 }));
    await login('a@b.vn', 'secret');
    expect(getAccessToken()).toBe('abc');
    expect(JSON.stringify({ ...localStorage })).not.toContain('abc');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('abc');
  });

  it('on 401 refreshes once (with X-Requested-With + credentials) and retries once', async () => {
    setAccessToken('old');
    fetchMock
      .mockResolvedValueOnce(json({ code: 'unauthenticated', message: 'expired', request_id: 'r1', details: null }, 401))
      .mockResolvedValueOnce(json({ access_token: 'new', expires_in: 900 }))
      .mockResolvedValueOnce(json({ ok: true }));

    const res = await request<{ ok: boolean }>('/vouchers');
    expect(res).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const [refreshUrl, refreshInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(refreshUrl).toBe('/api/v1/auth/refresh');
    expect(refreshInit.method).toBe('POST');
    expect(refreshInit.credentials).toBe('include');
    expect((refreshInit.headers as Record<string, string>)['X-Requested-With']).toBe('XMLHttpRequest');

    expect(headerOf(fetchMock.mock.calls[2], 'Authorization')).toBe('Bearer new');
    expect(getAccessToken()).toBe('new');
  });

  it('does not loop: a second 401 after refresh triggers auth failure and throws', async () => {
    setAccessToken('old');
    const onFail = vi.fn();
    onAuthFailure(onFail);
    fetchMock
      .mockResolvedValueOnce(json({ code: 'unauthenticated', message: 'a', request_id: null, details: null }, 401))
      .mockResolvedValueOnce(json({ access_token: 'new', expires_in: 900 }))
      .mockResolvedValueOnce(json({ code: 'unauthenticated', message: 'b', request_id: null, details: null }, 401));

    await expect(request('/me')).rejects.toMatchObject({ status: 401, code: 'unauthenticated' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
  });

  it('when refresh fails it does not retry and reports auth failure', async () => {
    setAccessToken('old');
    const onFail = vi.fn();
    onAuthFailure(onFail);
    fetchMock
      .mockResolvedValueOnce(json({ code: 'unauthenticated', message: 'a', request_id: null, details: null }, 401))
      .mockResolvedValueOnce(json({ code: 'unauthenticated', message: 'no cookie', request_id: null, details: null }, 401));

    await expect(request('/me')).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('shares a single refresh between concurrent 401s', async () => {
    setAccessToken('old');
    let resolveRefresh!: (r: Response) => void;
    fetchMock.mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return new Promise<Response>((r) => (resolveRefresh = r));
      if (getAccessToken() === 'new') return Promise.resolve(json({ url }));
      return Promise.resolve(json({ code: 'unauthenticated', message: 'x', request_id: null, details: null }, 401));
    });
    const p = Promise.all([request('/a'), request('/b')]);
    await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'));
    resolveRefresh(json({ access_token: 'new', expires_in: 900 }));
    await p;
    const refreshCalls = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/auth/refresh'));
    expect(refreshCalls).toHaveLength(1);
  });

  it('parses the error envelope (code, message, request_id, details)', async () => {
    setAccessToken('t');
    fetchMock.mockResolvedValueOnce(
      json(
        {
          code: 'version_conflict',
          message: 'Dữ liệu đã bị thay đổi bởi người khác, hãy tải lại',
          request_id: 'req-123',
          details: { current_version: 4 },
        },
        409,
      ),
    );
    const err = (await request('/vouchers/1', { method: 'PATCH', body: { version: 3 } }).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(409);
    expect(err.code).toBe('version_conflict');
    expect(err.message).toContain('tải lại');
    expect(err.requestId).toBe('req-123');
    expect(err.details).toEqual({ current_version: 4 });
  });

  it('falls back gracefully for non-JSON errors and network failures', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502, headers: { 'X-Request-ID': 'rid-9' } }));
    const err = (await request('/x').catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('http_error');
    expect(err.status).toBe(502);
    expect(err.requestId).toBe('rid-9');

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const err2 = (await request('/x').catch((e: unknown) => e)) as ApiError;
    expect(err2.code).toBe('network_error');
  });

  it('maps validation details to field errors', () => {
    const err = new ApiError(422, 'invalid', 'Dữ liệu không hợp lệ', 'r', [
      { loc: ['body', 'title'], msg: 'Field required', type: 'missing' },
      { field: 'source_url', code: 'host_not_allowed', message: 'phải là HTTPS' },
    ]);
    expect(fieldErrors(err)).toEqual({ title: 'Field required', source_url: 'phải là HTTPS' });
    expect(fieldErrors(new Error('x'))).toEqual({});
  });

  it('builds query strings skipping empty values', () => {
    expect(buildUrl('/vouchers', { status: 'verified', q: '', brand_id: undefined, page: 2 })).toBe(
      '/api/v1/vouchers?status=verified&page=2',
    );
  });

  it('refreshAccessToken returns false on network error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await expect(refreshAccessToken()).resolves.toBe(false);
  });
});
