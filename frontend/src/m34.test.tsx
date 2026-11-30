import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { App } from './App';
import { setAccessToken } from './api/client';
import { CredentialSection } from './components/DestinationOps';
import { NotificationBell } from './components/NotificationBell';
import { validateReconcile } from './components/PublishOps';
import { AFFILIATE_CSV_COLUMNS, affiliateCsvTemplate } from './lib/csv';
import { vnDateRangeToIso } from './lib/datetime';
import { formatPercent, formatVnd, permalinkHint } from './lib/format';
import { AffiliateImport, validateSyncRange } from './pages/AffiliatePage';
import { KpiCards, RecommendationsPanel, sortRows } from './pages/AnalyticsPage';
import { notificationLink } from './pages/NotificationsPage';
import { makeDestination, makePost } from './test/fixtures';
import type { AnalyticsSummary, BreakdownRow, Recommendations } from './types/api';

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const envelope = (status: number, code: string, message: string, details: unknown = null) =>
  json({ code, message, request_id: 'req-1', details }, status);
const page = (items: unknown[]) => ({ items, page: 1, page_size: 100, total: items.length });

/* ---------------------------------------------------------------- helpers */

function userWith(roles: string[]) {
  return { id: 9, email: 'u@2ly.vn', full_name: 'U', roles, active: true, last_login_at: null, version: 1 };
}

/** fetch mock routing the shared shell endpoints plus a per-test handler. */
function shellFetch(roles: string[], handler: (path: string, init: RequestInit | undefined, url: string) => Response | undefined) {
  return vi.fn<typeof fetch>((input, init) => {
    const url = String(input);
    const path = url.replace('/api/v1', '').split('?')[0]!;
    const custom = handler(path, init, url);
    if (custom) return Promise.resolve(custom);
    if (path === '/auth/refresh') return Promise.resolve(json({ access_token: 't', expires_in: 900 }));
    if (path === '/me') return Promise.resolve(json(userWith(roles)));
    if (path === '/system/info') {
      return Promise.resolve(json({ app_env: 'production', version: '0.3.0', timezone: 'Asia/Ho_Chi_Minh', demo_mode: false, allowed_website_domains: [] }));
    }
    if (path === '/settings/global-stop') return Promise.resolve(json({ paused: false, reason: null, updated_by: null, updated_at: null }));
    if (path === '/notifications') return Promise.resolve(json({ items: [], page: 1, page_size: 1, total: 0 }));
    if (path === '/websites' || path === '/campaigns') return Promise.resolve(json(page([])));
    if (path === '/destinations') return Promise.resolve(json(page([makeDestination({ id: 3, channel: 'facebook_page', external_id: 'dealpage' })])));
    if (path.endsWith('/approvals') || path.endsWith('/attempts')) return Promise.resolve(json([]));
    return Promise.resolve(envelope(404, 'not_found', 'nf'));
  });
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/* ---------------------------------------------------------------- M3: post detail */

describe('Post detail: retry / reconcile', () => {
  beforeEach(() => setAccessToken(null));

  it.each(['DRAFT', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'UNKNOWN', 'CANCELLED'])('hides "Thử lại" for %s', async (status) => {
    vi.stubGlobal('fetch', shellFetch(['admin'], (p) => (p === '/posts/11' ? json(makePost({ status })) : undefined)));
    renderAt('/posts/11');
    expect(await screen.findByText('Lịch sử duyệt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Thử lại' })).not.toBeInTheDocument();
    if (status !== 'UNKNOWN') expect(screen.queryByRole('button', { name: 'Đối soát' })).not.toBeInTheDocument();
  });

  it('shows "Thử lại" for FAILED and renders the server 409 unsafe_retry message', async () => {
    const fetchMock = shellFetch(['editor'], (p, init) => {
      if (p === '/posts/11' && (!init?.method || init.method === 'GET')) {
        return json(makePost({ status: 'FAILED', last_error: 'permanent: (#200) bad content' }));
      }
      if (p === '/posts/11/retry') {
        return envelope(409, 'unsafe_retry', 'Lỗi này không an toàn để thử lại (có thể đã đăng hoặc lỗi nội dung)');
      }
      return undefined;
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAt('/posts/11');
    await user.click(await screen.findByRole('button', { name: 'Thử lại' }));
    const dialog = screen.getByRole('dialog', { name: 'Thử lại bài #11' });
    await user.click(within(dialog).getByRole('button', { name: 'Thử lại' }));
    expect(await within(dialog).findByText(/không an toàn để thử lại/)).toBeInTheDocument();
    expect(within(dialog).getByText(/hệ thống không cho thử lại/)).toBeInTheDocument();
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/posts/11/retry'))!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ version: 4 });
  });

  it('reconcile dialog: explains no auto-retry, validates note/evidence, sends ReconcileIn with version', async () => {
    let sent: unknown = null;
    const fetchMock = shellFetch(['reviewer'], (p, init) => {
      if (p === '/posts/11' && (!init?.method || init.method === 'GET')) return json(makePost({ status: 'UNKNOWN' }));
      if (p === '/posts/11/reconcile') {
        sent = JSON.parse(String(init!.body));
        return json(makePost({ status: 'PUBLISHED', permalink: 'https://www.facebook.com/dealpage/posts/42', version: 5 }));
      }
      return undefined;
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAt('/posts/11');
    expect(await screen.findByText(/Hệ thống không bao giờ tự thử lại bài UNKNOWN/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Đối soát' }));
    const dialog = await screen.findByRole('dialog', { name: 'Đối soát bài #11' });
    expect(within(dialog).getByText(/không bao giờ tự thử lại/)).toBeInTheDocument();
    // Exact permalink hint for the destination's channel (Page, external_id "dealpage").
    expect(within(dialog).getByLabelText('Permalink')).toHaveAttribute('placeholder', 'https://www.facebook.com/dealpage/posts/<id>');

    // Empty submit → note + evidence errors, nothing sent.
    await user.click(within(dialog).getByRole('button', { name: 'Ghi nhận đối soát' }));
    expect(within(dialog).getByText(/Ghi chú bắt buộc/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Cần permalink hoặc ID bài ngoài/)).toBeInTheDocument();
    expect(sent).toBeNull();

    // Non-http permalink rejected.
    await user.type(within(dialog).getByLabelText('Permalink'), 'javascript:alert(1)');
    await user.type(within(dialog).getByLabelText(/Ghi chú đối soát/), 'Đã kiểm tra trên fanpage');
    await user.click(within(dialog).getByRole('button', { name: 'Ghi nhận đối soát' }));
    expect(within(dialog).getByText('Permalink phải là URL http(s).')).toBeInTheDocument();
    expect(sent).toBeNull();

    await user.clear(within(dialog).getByLabelText('Permalink'));
    await user.type(within(dialog).getByLabelText('Permalink'), 'https://www.facebook.com/dealpage/posts/42');
    await user.click(within(dialog).getByRole('button', { name: 'Ghi nhận đối soát' }));
    expect(await screen.findByText('Đã ghi nhận: bài đã đăng.')).toBeInTheDocument();
    expect(sent).toEqual({
      version: 4,
      outcome: 'published',
      external_id: null,
      permalink: 'https://www.facebook.com/dealpage/posts/42',
      note: 'Đã kiểm tra trên fanpage',
    });
  });

  it('validateReconcile: not_published needs only a note', () => {
    expect(validateReconcile('not_published', '', '', 'ok')).toEqual({ note: expect.any(String) });
    expect(validateReconcile('not_published', '', '', 'Không thấy bài')).toEqual({});
    expect(validateReconcile('published', '123_456', '', 'Thấy bài')).toEqual({});
  });

  it('permalink hints follow the channel and external_id', () => {
    expect(permalinkHint('facebook_group', '123')).toBe('https://www.facebook.com/groups/123/posts/<id>');
    expect(permalinkHint('facebook_page', 'dealpage')).toBe('https://www.facebook.com/dealpage/posts/<id>');
    expect(permalinkHint('telegram_channel', 'dealhcm')).toBe('https://t.me/dealhcm/<id>');
  });
});

/* ---------------------------------------------------------------- M3: credentials */

describe('Destination credential section', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('tok');
  });

  it('sends the token once, clears the field and never renders the token back', async () => {
    const secret = 'EAAB-super-secret-token-123456';
    const d = makeDestination({ id: 5, channel: 'telegram_channel', external_id: 'dealhcm', version: 7 });
    fetchMock.mockResolvedValueOnce(
      json({ ...d, has_credential: true, credential_set_at: '2026-11-30T01:00:00Z', credential_expires_at: null, version: 8 }),
    );
    const onChanged = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<CredentialSection destination={d} canManage onChanged={onChanged} />);
    expect(screen.getByText('Chưa có token')).toBeInTheDocument();
    const input = screen.getByLabelText(/^Token/, { selector: 'input' });
    expect(input).toHaveAttribute('type', 'password');
    await user.type(input, secret);
    await user.click(screen.getByRole('button', { name: 'Lưu token' }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/destinations/5/credential');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({ version: 7, token: secret, expires_at: null });

    const updated = onChanged.mock.calls[0]![0];
    rerender(<CredentialSection destination={updated} canManage onChanged={onChanged} />);
    expect(screen.getByText('Đã có token')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Token mới/, { selector: 'input' })).toHaveValue('');
    expect(document.body.innerHTML).not.toContain(secret);
  });

  it('explains 409 provider_unavailable as PUBLISH_MODE=off; delete asks for confirmation', async () => {
    const d = makeDestination({ id: 5, channel: 'facebook_page', has_credential: true, credential_set_at: '2026-11-30T01:00:00Z' });
    fetchMock.mockResolvedValueOnce(envelope(409, 'provider_unavailable', 'PUBLISH_MODE=off'));
    const user = userEvent.setup();
    render(<CredentialSection destination={d} canManage onChanged={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Kiểm tra token' }));
    expect(await screen.findByText('Không kiểm tra được: PUBLISH_MODE=off')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Xóa token' }));
    expect(screen.getByRole('dialog', { name: 'Xóa token' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows the check result ok/provider_code', async () => {
    const d = makeDestination({ id: 5, channel: 'facebook_page', has_credential: true });
    fetchMock.mockResolvedValueOnce(json({ ok: false, provider_code: '190', error: 'Session has expired' }));
    const user = userEvent.setup();
    render(<CredentialSection destination={d} canManage onChanged={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Kiểm tra token' }));
    expect(await screen.findByText(/Token không hợp lệ/)).toBeInTheDocument();
    expect(screen.getByText('190')).toBeInTheDocument();
    expect(screen.getByText('Session has expired')).toBeInTheDocument();
  });

  it('Facebook groups have no token form', () => {
    render(<CredentialSection destination={makeDestination()} canManage onChanged={vi.fn()} />);
    expect(screen.queryByLabelText(/^Token/, { selector: 'input' })).not.toBeInTheDocument();
    expect(screen.getByText(/chỉ đăng thủ công/)).toBeInTheDocument();
  });

  it('destination detail shows paused_reason prominently with Resume', async () => {
    setAccessToken(null);
    vi.stubGlobal(
      'fetch',
      shellFetch(['operator'], (p) =>
        p === '/destinations/5'
          ? json(makeDestination({ id: 5, channel: 'telegram_channel', paused_reason: 'auth_error 401: token revoked' }))
          : undefined,
      ),
    );
    renderAt('/destinations/5');
    const alert = await screen.findByText('Kênh đang tạm dừng');
    expect(alert.closest('[role="alert"]')).toHaveTextContent('auth_error 401: token revoked');
    expect(screen.getByText(/Hệ thống tự tạm dừng vì lỗi token/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tiếp tục' })).toBeInTheDocument();
    // operator is not admin → no token form
    expect(screen.queryByLabelText(/^Token/, { selector: 'input' })).not.toBeInTheDocument();
  });
});

/* ---------------------------------------------------------------- M3: notifications */

describe('Notification counter', () => {
  it('shows the unacked total, polls every 60 s while visible and pauses when hidden', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    setAccessToken('tok');
    let total = 2;
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(json({ items: [], page: 1, page_size: 1, total })));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter>
        <NotificationBell />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('notif-count')).toHaveTextContent('2');
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/api/v1/notifications?unacked=true&page_size=1');

    total = 5;
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(await screen.findByRole('link', { name: 'Thông báo: 5 chưa xem' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Hidden tab: no polling.
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => {
      vi.advanceTimersByTime(180_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Visible again: immediate refresh.
    total = 0;
    vis.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(screen.queryByTestId('notif-count')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('links notifications to their object', () => {
    expect(notificationLink({ object_type: 'post', object_id: '11' })).toEqual({ to: '/posts/11', text: 'Bài #11' });
    expect(notificationLink({ object_type: 'voucher', object_id: '7' })?.to).toBe('/vouchers/7');
    expect(notificationLink({ object_type: 'destination', object_id: '3' })?.to).toBe('/destinations/3');
    expect(notificationLink({ object_type: 'queue', object_id: null })?.to).toBe('/assistant');
    expect(notificationLink({ object_type: null, object_id: null })).toBeNull();
  });

  it('notifications page acks with "Đã xem"', async () => {
    setAccessToken(null);
    let acked = false;
    const n = { id: 4, kind: 'auth_error', severity: 'critical', title: 'Kênh X bị lỗi quyền/token', body: '', object_type: 'destination', object_id: '5', created_at: '2026-11-30T00:00:00Z', acknowledged_at: null, acknowledged_by: null };
    const fetchMock = shellFetch(['operator'], (p, _init, url) => {
      if (p === '/notifications/4/ack') {
        acked = true;
        return json({ ...n, acknowledged_at: '2026-11-30T01:00:00Z', acknowledged_by: 9 });
      }
      if (p === '/notifications' && !url.includes('page_size=1')) return json({ items: acked ? [] : [n], page: 1, page_size: 25, total: acked ? 0 : 1 });
      return undefined;
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAt('/notifications');
    expect(await screen.findByText('Kênh X bị lỗi quyền/token')).toBeInTheDocument();
    expect(screen.getByText('Nghiêm trọng')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kênh #5' })).toHaveAttribute('href', '/destinations/5');
    await user.click(screen.getByRole('button', { name: 'Đã xem' }));
    expect(await screen.findByText('Không có thông báo chưa xem.')).toBeInTheDocument();
    expect(acked).toBe(true);
  });
});

/* ---------------------------------------------------------------- M4: analytics */

const summary: AnalyticsSummary = {
  range: { start: '2026-11-01T00:00:00+07:00', end: '2026-12-01T00:00:00+07:00' },
  clicks: 0,
  orders_approved: 0,
  orders_pending: 2,
  orders_rejected: 1,
  orders_reversed: 0,
  commission_approved: '1250000.00',
  commission_pending: '30000.50',
  conversion_rate: null,
  epc: null,
  ctr: null,
  roi: null,
  bot_clicks_filtered: 7,
  orders_unattributed: 3,
  posts_published: 12,
  notes: ['Doanh thu = hoa hồng đơn approved; không tính click outbound là đơn.'],
};

function kpiValue(labelText: string): string {
  const card = screen.getByText(labelText).closest('.stat-card')!;
  return card.querySelector('.stat-value')!.textContent ?? '';
}

describe('Analytics', () => {
  it('KPI cards show N/A for null epc/ctr/conversion/roi and format VND', () => {
    render(<KpiCards summary={summary} />);
    expect(kpiValue('EPC (hoa hồng / click)')).toBe('N/A');
    expect(kpiValue('CTR')).toBe('N/A');
    expect(kpiValue('Tỷ lệ chuyển đổi')).toBe('N/A');
    expect(kpiValue('ROI')).toBe('N/A');
    expect(kpiValue('Hoa hồng approved')).toBe('1.250.000 VND');
    expect(kpiValue('Hoa hồng pending')).toBe('30.001 VND');
    expect(kpiValue('Click (đã lọc bot)')).toBe('0');
    expect(kpiValue('Click bot đã loại')).toBe('7');
    expect(kpiValue('Đơn chưa gán bài')).toBe('3');
    expect(kpiValue('Bài đã đăng')).toBe('12');
    expect(screen.getByText(summary.notes[0]!)).toBeInTheDocument();
  });

  it('formats non-null ratios and VND EPC', () => {
    render(<KpiCards summary={{ ...summary, clicks: 400, epc: 3125, conversion_rate: 0.0125, ctr: null }} />);
    expect(kpiValue('EPC (hoa hồng / click)')).toBe('3.125 VND');
    expect(kpiValue('Tỷ lệ chuyển đổi')).toBe('1,25%');
    expect(kpiValue('CTR')).toBe('N/A');
    expect(formatPercent(null)).toBe('N/A');
    expect(formatVnd(null)).toBe('N/A');
  });

  it('recommendations: insufficient_data shows the message and thresholds, no allocation', () => {
    const rec: Recommendations = {
      status: 'insufficient_data', min_clicks: 100, min_orders: 5, websites: [], suggested_allocation: null,
      message: 'Chưa đủ dữ liệu để kết luận; giữ phân bổ hiện tại.',
    };
    render(
      <MemoryRouter>
        <RecommendationsPanel rec={rec} campaignId="5" />
      </MemoryRouter>,
    );
    expect(screen.getByText('Chưa đủ dữ liệu để kết luận; giữ phân bổ hiện tại.')).toBeInTheDocument();
    expect(screen.getByText(/tối thiểu 100 click và 5 đơn approved/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('recommendations: ok shows the suggested allocation and a manual link to the campaign', () => {
    const row = (id: number, name: string): BreakdownRow => ({
      id, name, clicks: 200, orders_approved: 6, orders_pending: 0, orders_rejected: 0, orders_reversed: 0,
      commission_approved: '60000.00', commission_pending: '0.00', conversion_rate: 0.03, epc: 300, ctr: null, roi: null,
    });
    const rec: Recommendations = {
      status: 'ok', websites: [row(1, 'example.vn'), row(2, 'deal.vn')], suggested_allocation: { '1': 60, '2': 40 },
      message: 'Đề xuất theo EPC; cần người duyệt áp dụng vào chiến dịch.',
    };
    render(
      <MemoryRouter>
        <RecommendationsPanel rec={rec} campaignId="5" />
      </MemoryRouter>,
    );
    expect(screen.getByText('example.vn')).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Mở chiến dịch/ })).toHaveAttribute('href', '/campaigns/5');
    expect(screen.getByText('không tự áp dụng')).toBeInTheDocument();
  });

  it('sorts breakdown rows with null as lowest', () => {
    const base = { orders_approved: 0, orders_pending: 0, orders_rejected: 0, orders_reversed: 0, commission_pending: '0', conversion_rate: null, ctr: null, roi: null };
    const rows: BreakdownRow[] = [
      { ...base, id: 1, name: 'a', clicks: 5, commission_approved: '100', epc: null },
      { ...base, id: 2, name: 'b', clicks: 50, commission_approved: '20', epc: 2 },
    ];
    expect(sortRows(rows, 'commission_approved', 'desc').map((r) => r.id)).toEqual([1, 2]);
    expect(sortRows(rows, 'epc', 'desc').map((r) => r.id)).toEqual([2, 1]);
    expect(sortRows(rows, 'clicks', 'asc').map((r) => r.id)).toEqual([1, 2]);
  });

  it('page requests VN-day ranges with +07:00 and exports CSV via authenticated fetch', async () => {
    setAccessToken(null);
    const createObjectURL = vi.fn(() => 'blob:x');
    const orig = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    onTestFinished(() => {
      URL.createObjectURL = orig.create;
      URL.revokeObjectURL = orig.revoke;
    });
    const fetchMock = shellFetch(['analyst'], (p) => {
      if (p === '/analytics/summary') return json(summary);
      if (p.startsWith('/analytics/')) return json({ items: [] });
      if (p === '/analytics-recommendations') {
        return json({ status: 'insufficient_data', min_clicks: 100, min_orders: 5, websites: [], suggested_allocation: null, message: 'Chưa đủ dữ liệu' });
      }
      if (p === '/analytics-export') return new Response('﻿id,name\r\n', { status: 200, headers: { 'Content-Type': 'text/csv' } });
      return undefined;
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAt('/analytics');
    expect(await screen.findByText('Hoa hồng approved')).toBeInTheDocument();
    const summaryUrl = String(fetchMock.mock.calls.find((c) => String(c[0]).includes('/analytics/summary'))![0]);
    expect(decodeURIComponent(summaryUrl)).toMatch(/start=\d{4}-\d{2}-\d{2}T00:00:00\+07:00&end=\d{4}-\d{2}-\d{2}T00:00:00\+07:00/);

    await user.click(screen.getByRole('button', { name: 'CSV đơn hàng' }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls.find((c) => String(c[0]).includes('/analytics-export'))! as [string, RequestInit];
    expect(url).toContain('kind=orders');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t');
  });

  it('vnDateRangeToIso is inclusive of the end day', () => {
    expect(vnDateRangeToIso('2026-11-01', '2026-11-30')).toEqual({
      start: '2026-11-01T00:00:00+07:00',
      end: '2026-12-01T00:00:00+07:00',
    });
  });
});

/* ---------------------------------------------------------------- M4: affiliate */

describe('Affiliate import / sync', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('tok');
  });

  const csv = (name: string) => new File([`${AFFILIATE_CSV_COLUMNS.join(',')}\n`], name, { type: 'text/csv' });

  it('disables Import while rows have errors, then commits with an Idempotency-Key', async () => {
    const onImported = vi.fn();
    const user = userEvent.setup();
    render(<AffiliateImport onImported={onImported} />);

    fetchMock.mockResolvedValueOnce(
      json({
        mode: 'preview',
        summary: { total: 2, invalid: 1 },
        rows: [
          { line: 2, external_order_id: 'AT-1', errors: [] },
          { line: 3, external_order_id: 'AT-2', errors: [{ field: 'status', message: 'pending|approved|rejected|reversed' }] },
        ],
      }),
    );
    await user.upload(screen.getByLabelText(/File CSV/), csv('bad.csv'));
    await user.click(screen.getByRole('button', { name: 'Xem trước' }));
    expect(await screen.findByText('pending|approved|rejected|reversed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/api/v1/affiliate/import?mode=preview');

    fetchMock.mockResolvedValueOnce(
      json({ mode: 'preview', summary: { total: 1, invalid: 0 }, rows: [{ line: 2, external_order_id: 'AT-1', errors: [] }] }),
    );
    await user.upload(screen.getByLabelText(/File CSV/), csv('good.csv'));
    await user.click(screen.getByRole('button', { name: 'Xem trước' }));
    const importBtn = await screen.findByRole('button', { name: 'Import' });
    await waitFor(() => expect(importBtn).toBeEnabled());

    fetchMock.mockResolvedValueOnce(json({ mode: 'commit', summary: { total: 1, invalid: 0 }, outcomes: { created: 1 } }));
    await user.click(importBtn);
    expect(await screen.findByText(/Đã import 1 dòng/)).toBeInTheDocument();
    expect(screen.getByText('Tạo mới')).toBeInTheDocument();
    expect(onImported).toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(url).toBe('/api/v1/affiliate/import?mode=commit');
    expect(init.method).toBe('POST');
    const key = (init.headers as Record<string, string>)['Idempotency-Key'];
    expect(key).toMatch(/^[0-9a-f-]{16,}$/i);
    expect(init.body).toBeInstanceOf(FormData);
  });

  it('template download contains the backend CSV_COLUMNS', () => {
    expect(affiliateCsvTemplate().replace('﻿', '').trim()).toBe(
      'provider,external_order_id,status,commission,currency,occurred_at,subid,order_value,merchant,updated_at',
    );
  });

  it('sync range: max 31 days, start <= end', () => {
    expect(validateSyncRange('2026-11-01', '2026-12-01')).toBeNull(); // 31 days inclusive
    expect(validateSyncRange('2026-11-01', '2026-12-02')).toMatch(/31 ngày/);
    expect(validateSyncRange('2026-11-10', '2026-11-01')).toMatch(/trước/);
  });
});

describe('Affiliate page (analyst): AccessTrade sync polls the job', () => {
  it('starts a job with +07:00 since/until and shows result counts', async () => {
    setAccessToken(null);
    let body: unknown = null;
    let polls = 0;
    const fetchMock = shellFetch(['analyst'], (p, init) => {
      if (p === '/affiliate/orders') return json(page([]));
      if (p === '/affiliate/sync/accesstrade') {
        body = JSON.parse(String(init!.body));
        return json({ job_id: 77, status: 'queued' }, 202);
      }
      if (p === '/jobs/77') {
        polls++;
        return json({
          id: 77, type: 'affiliate_sync', status: 'succeeded', payload_json: {}, error: null, attempts: 1,
          result_json: { fetched: 4, created: 3, unchanged: 1 }, created_at: '2026-11-30T00:00:00Z', started_at: null,
          finished_at: '2026-11-30T00:01:00Z',
        });
      }
      return undefined;
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAt('/affiliate');
    expect(await screen.findByText('Chưa có đơn nào phù hợp.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Từ ngày/), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText(/^Đến ngày/), { target: { value: '2026-11-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đồng bộ AccessTrade' }));
    expect(await screen.findByText('Đã lấy')).toBeInTheDocument();
    expect(body).toEqual({ since: '2026-11-01T00:00:00+07:00', until: '2026-12-01T00:00:00+07:00' });
    expect(polls).toBeGreaterThan(0);
    expect(screen.getByText('Tạo mới').nextElementSibling).toHaveTextContent('3');
  });

  it('editor sees orders but not import/sync', async () => {
    setAccessToken(null);
    vi.stubGlobal('fetch', shellFetch(['editor'], (p) => (p === '/affiliate/orders' ? json(page([])) : undefined)));
    renderAt('/affiliate');
    expect(await screen.findByText('Chưa có đơn nào phù hợp.')).toBeInTheDocument();
    expect(screen.queryByText('Nhập đơn từ CSV')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đồng bộ AccessTrade' })).not.toBeInTheDocument();
  });
});
