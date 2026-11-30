import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { setAccessToken } from './api/client';
import { makeCampaign, makeDestination, makePost } from './test/fixtures';

const admin = { id: 1, email: 'admin@2ly.vn', full_name: 'Admin', roles: ['admin'], active: true, last_login_at: null, version: 1 };
const website = {
  id: 1, domain: 'example.vn', name: 'Ex', base_url: 'https://example.vn', timezone: 'Asia/Ho_Chi_Minh',
  adapter_type: 'json_api', config_json: {}, enabled: true, weight: 50, canonical_website_id: null, notes: '',
  last_sync_at: '2026-11-30T01:00:00Z', last_sync_success_at: null, last_sync_status: 'failed', last_sync_error: 'timeout',
  version: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
};
const voucher = {
  id: 7, website_id: 1, brand_id: 1, external_id: 'X1', offer_key: 'k', title: 'Giảm 30k', description: '', conditions: '',
  source_url: null, landing_url: null, affiliate_url: 'https://go.isclix.com/deep_link/abc', source_provider: 'accesstrade', starts_at: null, expires_at: '2026-12-01T00:00:00Z', status: 'pending_review',
  verified_at: null, verified_by: null, evidence_ref: null, source_checked_at: null, revoked_reason: null,
  commission_amount: '1500.00', currency: 'VND', origin: 'manual', is_demo: false, current_revision: 2, version: 3,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', stale: false,
  eligibility: ['status_pending_review', 'missing_required_fields'],
};
const page = (items: unknown[]) => ({ items, page: 1, page_size: 100, total: items.length });

function route(url: string): unknown {
  const path = url.replace('/api/v1', '').split('?')[0]!;
  if (path === '/auth/refresh') return { access_token: 't', expires_in: 900 };
  if (path === '/me') return admin;
  if (path === '/system/info') return { app_env: 'development', version: '0.2.0', timezone: 'Asia/Ho_Chi_Minh', demo_mode: false, allowed_website_domains: ['example.vn'] };
  if (path === '/settings/global-stop') return { paused: true, reason: 'sự cố', updated_by: 1, updated_at: '2026-11-30T00:00:00Z' };
  if (path === '/websites') return page([website]);
  if (path === '/brands') return page([{ id: 1, slug: 'highlands', name: 'Highlands', assets_json: {}, default_commission_amount: null, currency: 'VND', version: 1 }]);
  if (path === '/vouchers') return page([voucher]);
  if (path === '/vouchers/7') return voucher;
  if (path === '/vouchers/7/revisions') {
    return [
      { revision: 2, payload_hash: 'b', snapshot_json: { title: 'Giảm 30k' }, reason: 'edit', created_by: 1, created_at: '2026-11-02T00:00:00Z' },
      { revision: 1, payload_hash: 'a', snapshot_json: { title: 'Giảm 20k' }, reason: 'create', created_by: 1, created_at: '2026-11-01T00:00:00Z' },
    ];
  }
  if (path === '/destinations') return page([makeDestination(), makeDestination({ id: 4, name: 'Nhóm mới', permission_status: 'unverified' })]);
  if (path === '/templates') return page([]);
  if (path === '/campaigns') return page([makeCampaign()]);
  if (path === '/campaigns/5') return makeCampaign();
  if (path === '/posts') return page([makePost()]);
  if (path === '/posts/11') return makePost({ guard: ['rate_limited'] });
  if (path === '/posts/11/approvals') return [{ id: 1, content_hash: 'abc', decision: 'rejected', reviewer_id: 3, reason: 'Sai giá', decided_at: '2026-11-29T01:00:00Z' }];
  if (path === '/calendar') return [makePost({ status: 'SCHEDULED' })];
  if (path === '/assistant/queue') {
    return {
      items: [
        {
          post: makePost({ status: 'MANUAL_READY' }),
          destination: { id: 3, name: 'Hội săn deal HCM', url: 'https://www.facebook.com/groups/123456', rules_text: 'Chỉ thứ 2' },
          blocked_reasons: [],
          can_post: true,
        },
      ],
    };
  }
  if (path === '/destinations/5') {
    return makeDestination({ id: 5, channel: 'telegram_channel', name: 'Kênh Telegram deal', external_id: 'dealhcm', url: 'https://t.me/dealhcm', has_credential: true, paused_reason: 'auth_error 401: token expired' });
  }
  if (path === '/posts/11/attempts') return [];
  if (path === '/notifications') {
    const unacked = url.includes('unacked=true');
    const n = { id: 1, kind: 'publish_unknown', severity: 'critical', title: 'Bài #11 không rõ đã đăng hay chưa', body: 'Kiểm tra trên kênh', object_type: 'post', object_id: '11', created_at: '2026-11-30T00:00:00Z', acknowledged_at: null, acknowledged_by: null };
    return { items: [n], page: 1, page_size: unacked && url.includes('page_size=1') ? 1 : 25, total: 3 };
  }
  if (path === '/analytics/summary') {
    return {
      range: { start: '2026-11-01T00:00:00+07:00', end: '2026-12-01T00:00:00+07:00' }, clicks: 120, orders_approved: 3, orders_pending: 1,
      orders_rejected: 0, orders_reversed: 0, commission_approved: '45000.00', commission_pending: '15000.00', conversion_rate: 0.025,
      epc: 375, ctr: null, roi: null, bot_clicks_filtered: 4, orders_unattributed: 1, posts_published: 9,
      notes: ['Click chỉ đếm qua link redirect /r/; bài dùng link trực tiếp được đo bằng GA4 trên website.'],
    };
  }
  if (path === '/analytics/websites' || path === '/analytics/destinations' || path === '/analytics/posts') {
    return { items: [{ id: 1, name: 'example.vn', clicks: 120, orders_approved: 3, orders_pending: 1, orders_rejected: 0, orders_reversed: 0, commission_approved: '45000.00', commission_pending: '15000.00', conversion_rate: 0.025, epc: 375, ctr: null, roi: null }] };
  }
  if (path === '/analytics-recommendations') {
    return { status: 'insufficient_data', min_clicks: 100, min_orders: 5, websites: [], suggested_allocation: null, message: 'Chưa đủ dữ liệu để kết luận; giữ phân bổ hiện tại.' };
  }
  if (path === '/affiliate/orders') {
    return page([{ id: 1, provider: 'accesstrade', external_order_id: 'AT-1001', subid: 'p11', post_id: 11, website_id: 1, merchant: 'highlands', status: 'approved', commission: '15000.00', currency: 'VND', occurred_at: '2026-11-29T03:00:00+00:00', source: 'api' }]);
  }
  if (path === '/users') return page([admin]);
  if (path === '/audit') return page([{ id: 1, actor_id: 1, action: 'voucher.edit', object_type: 'voucher', object_id: '7', reason: null, sanitized_diff: { title: { from: 'a', to: 'b' } }, request_id: 'r', occurred_at: '2026-11-30T00:00:00Z' }]);
  return { code: 'not_found', message: 'nf', request_id: null, details: null };
}

beforeEach(() => {
  setAccessToken(null);
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input) => Promise.resolve(new Response(JSON.stringify(route(String(input))), { status: 200 }))),
  );
});
afterEach(() => vi.unstubAllGlobals());

const cases: [string, RegExp | string][] = [
  ['/', 'Voucher theo trạng thái'],
  ['/websites', 'timeout'],
  ['/brands', 'highlands'],
  ['/vouchers', 'Giảm 30k'],
  ['/vouchers/new', 'Tạo voucher'],
  ['/vouchers/import', 'Tải file mẫu CSV'],
  ['/vouchers/7', 'Lịch sử revision'],
  ['/users', 'Người dùng'],
  ['/audit', 'voucher.edit'],
  ['/settings', /ĐANG DỪNG/],
  ['/destinations', 'Nhóm chưa xác minh bị khóa'],
  ['/campaigns', 'Highlands tháng 12'],
  ['/campaigns/5', 'Bài của chiến dịch'],
  ['/posts', 'Giảm 30k Highlands'],
  ['/posts/11', 'Lịch sử duyệt'],
  ['/approval', 'Bài #11'],
  ['/calendar', 'Hội săn deal HCM'],
  ['/assistant', 'Bạn tự đăng; hệ thống không tự đăng vào nhóm.'],
  ['/destinations/5', 'Kênh đang tạm dừng'],
  ['/notifications', 'Bài #11 không rõ đã đăng hay chưa'],
  ['/analytics', 'Hoa hồng approved'],
  ['/affiliate', 'AT-1001'],
];

describe('App smoke (silent refresh → page render)', () => {
  it.each(cases)('renders %s', async (path, text) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    );
    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    // Header shows the global-stop banner and the non-production DEMO banner.
    expect(await screen.findByText(/DỪNG KHẨN CẤP TOÀN HỆ THỐNG/)).toBeInTheDocument();
    expect(screen.getByText('DEMO')).toBeInTheDocument();
    expect(screen.getAllByText('admin@2ly.vn').length).toBeGreaterThan(0);
  });

  it('shows the revision diff on the voucher detail page', async () => {
    render(
      <MemoryRouter initialEntries={['/vouchers/7']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Giảm 20k')).toBeInTheDocument();
    expect(screen.getByText('Bản đầu tiên')).toBeInTheDocument();
  });

  it('enables every sidebar item (M2–M4) and has no unimplemented milestones', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    const nav = await screen.findByRole('complementary', { name: 'Điều hướng chính' });
    for (const name of ['Groups/Channels', 'Campaigns', 'Calendar', 'Content/Media', 'Approval', 'Publish Queue', 'Analytics', 'Affiliate', 'Notifications']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
    expect(within(nav).queryByText(/^M\d+$/)).not.toBeInTheDocument();
    expect(within(nav).queryByText(/Video|SEO/)).not.toBeInTheDocument();
  });

  it('shows the unacked notification count in the header', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('link', { name: 'Thông báo: 3 chưa xem' })).toBeInTheDocument();
    expect(screen.getByTestId('notif-count')).toHaveTextContent('3');
  });

  it('shows post guard reasons and the voucher affiliate url', async () => {
    render(
      <MemoryRouter initialEntries={['/posts/11']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Vượt giới hạn số bài của nhóm')).toBeInTheDocument();
    expect(screen.getByText('Sai giá')).toBeInTheDocument();
  });

  it('redirects to login when there is no valid refresh cookie', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response(JSON.stringify({ code: 'unauthenticated', message: 'x', request_id: null, details: null }), { status: 401 })),
      ),
    );
    render(
      <MemoryRouter initialEntries={['/vouchers']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Đăng nhập' })).toBeInTheDocument();
  });
});
