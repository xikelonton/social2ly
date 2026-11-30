import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { setAccessToken } from './api/client';

const admin = { id: 1, email: 'admin@2ly.vn', full_name: 'Admin', roles: ['admin'], active: true, last_login_at: null, version: 1 };
const website = {
  id: 1, domain: 'example.vn', name: 'Ex', base_url: 'https://example.vn', timezone: 'Asia/Ho_Chi_Minh',
  adapter_type: 'json_api', config_json: {}, enabled: true, weight: 50, canonical_website_id: null, notes: '',
  last_sync_at: '2026-11-30T01:00:00Z', last_sync_success_at: null, last_sync_status: 'failed', last_sync_error: 'timeout',
  version: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
};
const voucher = {
  id: 7, website_id: 1, brand_id: 1, external_id: 'X1', offer_key: 'k', title: 'Giảm 30k', description: '', conditions: '',
  source_url: null, landing_url: null, starts_at: null, expires_at: '2026-12-01T00:00:00Z', status: 'pending_review',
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
