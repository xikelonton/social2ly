import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { ApiError, setAccessToken } from './api/client';
import { AllocationInputsField, buildCampaignCreate, buildCampaignPatch, campaignToForm } from './components/CampaignForm';
import { GenerateWizard, destinationBlockers } from './components/GenerateWizard';
import { ErrorBox } from './components/ui';
import { allocationToInputs, inputsToAllocation } from './lib/allocation';
import { groupByVnDay, vnWeekStart, weekRange } from './lib/calendar';
import { REASON_LABELS } from './lib/labels';
import { AssistantCard } from './pages/AssistantPage';
import { parseWeekParam } from './pages/CalendarPage';
import { makeCampaign, makeDestination, makePost } from './test/fixtures';
import type { AssistantItem, Website } from './types/api';

const page = (items: unknown[]) => ({ items, page: 1, page_size: 100, total: items.length });
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

const website: Website = {
  id: 1, domain: 'example.vn', name: 'Ex', base_url: 'https://example.vn', timezone: 'Asia/Ho_Chi_Minh',
  adapter_type: 'manual', config_json: {}, enabled: true, weight: 50, canonical_website_id: null, notes: '',
  last_sync_at: null, last_sync_success_at: null, last_sync_status: null, last_sync_error: null,
  version: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
};
const website2: Website = { ...website, id: 2, domain: 'deal.vn', name: 'Deal' };

/* ---------------------------------------------------------------- guard errors */

describe('guard_failed (409) rendering', () => {
  it('lists every guard reason with its Vietnamese label', () => {
    const err = new ApiError(409, 'guard_failed', 'Không thể lên lịch', 'req-9', [
      { code: 'rate_limited', message: 'Vượt giới hạn số bài của nhóm' },
      { code: 'destination_not_allowed', message: 'Nhóm chưa được xác minh cho phép đăng' },
      { code: 'status_unverified', message: 'status_unverified' },
      { code: 'brand_new_code', message: 'Lý do mới từ máy chủ' },
    ]);
    render(<ErrorBox error={err} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Không thể lên lịch');
    const list = screen.getByRole('list', { name: 'Lý do bị chặn' });
    const items = within(list).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual([
      REASON_LABELS.rate_limited,
      REASON_LABELS.destination_not_allowed,
      'Chưa xác minh', // voucher eligibility code → eligibility label
      'Lý do mới từ máy chủ', // unknown code → server message
    ]);
    expect(screen.getByText('Lý do bị chặn:')).toBeInTheDocument();
  });

  it('mirrors every backend REASON_LABELS code', () => {
    const backendCodes = [
      'global_pause', 'campaign_inactive', 'outside_campaign_window', 'destination_disabled', 'destination_not_allowed',
      'destination_no_affiliate', 'destination_paused', 'brand_not_allowed_destination', 'brand_not_allowed_website',
      'voucher_changed', 'after_voucher_expiry', 'before_voucher_start', 'not_approved', 'content_changed',
      'duplicate_offer', 'rate_limited', 'past_schedule',
    ];
    for (const c of backendCodes) expect(REASON_LABELS[c], c).toBeTruthy();
  });
});

/* ---------------------------------------------------------------- assistant */

describe('Group Assistant card', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const writeText = vi.fn<(t: string) => Promise<void>>();
  beforeEach(() => {
    fetchMock.mockReset();
    writeText.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    setAccessToken('tok');
  });
  afterEach(() => vi.unstubAllGlobals());

  const item = (over: Partial<AssistantItem> = {}): AssistantItem => ({
    post: makePost({ status: 'MANUAL_READY', media_id: 9 }),
    destination: { id: 3, name: 'Hội săn deal HCM', url: 'https://www.facebook.com/groups/123456', rules_text: 'Chỉ thứ 2' },
    blocked_reasons: [],
    can_post: true,
    ...over,
  });

  const renderCard = (it: AssistantItem, onConfirmed = vi.fn()) =>
    render(
      <MemoryRouter>
        <AssistantCard item={it} canConfirm onConfirmed={onConfirmed} />
      </MemoryRouter>,
    );

  it('Copy puts the post body on the clipboard; open-group link is safe', async () => {
    const it = item();
    renderCard(it);
    fireEvent.click(screen.getByRole('button', { name: 'Copy nội dung' }));
    expect(writeText).toHaveBeenCalledWith(it.post.body);
    expect(await screen.findByText('Đã copy ✓')).toBeInTheDocument();
    const open = screen.getByRole('link', { name: 'Mở nhóm' });
    expect(open).toHaveAttribute('href', 'https://www.facebook.com/groups/123456');
    expect(open).toHaveAttribute('target', '_blank');
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('button', { name: 'Tải banner' })).toBeInTheDocument();
  });

  it('blocked item shows reasons and no copy button / confirm form', () => {
    renderCard(item({ can_post: false, blocked_reasons: ['destination_not_allowed', 'not_approved'] }));
    expect(screen.queryByRole('button', { name: 'Copy nội dung' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ghi nhận kết quả' })).not.toBeInTheDocument();
    expect(screen.getByText(REASON_LABELS.destination_not_allowed!)).toBeInTheDocument();
    expect(screen.getByText(REASON_LABELS.not_approved!)).toBeInTheDocument();
  });

  it('requires a permalink for "posted" and sends manual-confirm with version', async () => {
    const user = userEvent.setup();
    const onConfirmed = vi.fn();
    const it = item();
    renderCard(it, onConfirmed);
    const permalink = screen.getByLabelText(/Permalink bài đăng/);
    expect(permalink).toBeRequired();
    // Submit with an empty permalink: blocked client-side, nothing sent.
    fireEvent.submit(screen.getByRole('form', { name: /Ghi nhận kết quả bài #11/ }));
    expect(await screen.findByText(/Cần dán permalink/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    // "failed" does not require it.
    await user.click(screen.getByLabelText('Không đăng được'));
    expect(screen.getByLabelText(/Permalink bài đăng/)).not.toBeRequired();
    await user.click(screen.getByLabelText('Đã đăng'));

    const link = 'https://www.facebook.com/groups/123456/posts/987';
    fetchMock.mockResolvedValueOnce(json(makePost({ status: 'MANUAL_REPORTED', manual_outcome: 'posted', permalink: link })));
    await user.type(screen.getByLabelText(/Permalink bài đăng/), link);
    await user.click(screen.getByRole('button', { name: 'Ghi nhận kết quả' }));
    expect(onConfirmed).toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/posts/11/manual-confirm');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ version: 4, outcome: 'posted', permalink: link, note: null });
  });
});

/* ---------------------------------------------------------------- generate wizard */

describe('Generate wizard', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('tok');
  });
  afterEach(() => vi.unstubAllGlobals());

  const voucher = {
    id: 7, website_id: 1, brand_id: 1, external_id: 'X1', offer_key: 'k', title: 'Giảm 30k', description: '', conditions: 'x',
    source_url: null, landing_url: null, affiliate_url: null, source_provider: null, starts_at: null,
    expires_at: '2026-12-31T00:00:00Z', status: 'verified', verified_at: null, verified_by: null, evidence_ref: null,
    source_checked_at: null, revoked_reason: null, commission_amount: null, currency: 'VND', origin: 'manual', is_demo: false,
    current_revision: 2, version: 3, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', stale: false,
    eligibility: [],
  };
  const allowed = makeDestination();
  const locked = makeDestination({ id: 4, name: 'Nhóm chưa xác minh', external_id: '999', permission_status: 'unverified', allows_affiliate: false });

  it('only allowed destinations are selectable', () => {
    expect(destinationBlockers(allowed)).toEqual([]);
    expect(destinationBlockers(locked)).toEqual(['destination_not_allowed', 'destination_no_affiliate']);
  });

  it('posts the selected vouchers/destinations/options with an Idempotency-Key', async () => {
    fetchMock.mockImplementation((input) => {
      const path = String(input).replace('/api/v1', '').split('?')[0];
      if (path === '/vouchers') return Promise.resolve(json(page([voucher])));
      if (path === '/destinations') return Promise.resolve(json(page([allowed, locked])));
      if (path === '/templates') return Promise.resolve(json(page([])));
      if (path === '/campaigns/5/generate') {
        return Promise.resolve(
          json({ created_post_ids: [21], skipped: [{ voucher_id: 7, destination_id: 3, reasons: ['duplicate_offer'] }] }),
        );
      }
      return Promise.resolve(json({ code: 'not_found', message: 'nf', request_id: null, details: null }, 404));
    });
    const user = userEvent.setup();
    const onGenerated = vi.fn();
    render(
      <MemoryRouter>
        <GenerateWizard campaign={makeCampaign()} websites={[website]} brands={[]} onClose={() => {}} onGenerated={onGenerated} />
      </MemoryRouter>,
    );
    // The voucher list is requested with status=verified and the campaign brand.
    await user.click(await screen.findByRole('checkbox', { name: /Giảm 30k/ }));
    const vq = String(fetchMock.mock.calls.find((c) => String(c[0]).startsWith('/api/v1/vouchers'))?.[0]);
    expect(vq).toContain('status=verified');
    expect(vq).toContain('brand_id=1');
    await user.click(screen.getByRole('button', { name: 'Tiếp ›' }));

    const lockedBox = await screen.findByRole('checkbox', { name: /Nhóm chưa xác minh/ });
    expect(lockedBox).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /Hội săn deal HCM/ }));
    await user.click(screen.getByRole('button', { name: 'Tiếp ›' }));

    await user.selectOptions(screen.getByLabelText('Banner'), '');
    await user.click(screen.getByLabelText('Hướng dẫn'));
    await user.click(screen.getByLabelText(/Đề xuất giờ đăng/));
    await user.click(screen.getByRole('button', { name: 'Tạo bài' }));

    expect(await screen.findByRole('link', { name: 'Bài #21' })).toHaveAttribute('href', '/posts/21');
    expect(screen.getByText(REASON_LABELS.duplicate_offer!)).toBeInTheDocument();
    expect(onGenerated).toHaveBeenCalled();

    const call = fetchMock.mock.calls.find((c) => String(c[0]) === '/api/v1/campaigns/5/generate') as [string, RequestInit];
    expect(call[1].method).toBe('POST');
    expect((call[1].headers as Record<string, string>)['Idempotency-Key']).toMatch(/^[0-9a-f-]{32,36}$/);
    expect(JSON.parse(String(call[1].body))).toEqual({
      voucher_ids: [7],
      destination_ids: [3],
      template_id: null,
      banner_size: null,
      propose_schedule: false,
      content_type: 'guide',
    });
  });
});

/* ---------------------------------------------------------------- calendar */

describe('Calendar week grouping (Asia/Ho_Chi_Minh)', () => {
  // Week of Mon 30/11/2026 … Sun 06/12/2026 (VN). Monday 00:00 VN = 2026-11-29T17:00:00Z.
  const weekStart = vnWeekStart(new Date('2026-12-02T05:00:00Z'));

  it('computes Monday 00:00 VN and the +07:00 query range', () => {
    expect(weekStart.toISOString()).toBe('2026-11-29T17:00:00.000Z');
    expect(weekRange(weekStart)).toEqual({ start: '2026-11-30T00:00:00+07:00', end: '2026-12-07T00:00:00+07:00' });
    // Sunday 23:30 VN still belongs to the same week; Monday 00:30 VN (= Sunday 17:30 UTC) starts the next one.
    expect(vnWeekStart(new Date('2026-12-06T16:30:00Z')).toISOString()).toBe('2026-11-29T17:00:00.000Z');
    expect(vnWeekStart(new Date('2026-12-06T17:30:00Z')).toISOString()).toBe('2026-12-06T17:00:00.000Z');
    expect(parseWeekParam('2026-12-03').toISOString()).toBe('2026-11-29T17:00:00.000Z');
  });

  it('puts posts on the VN day across the UTC midnight boundary', () => {
    const posts = [
      makePost({ id: 1, scheduled_at: '2026-11-30T16:30:00Z' }), // Mon 23:30 VN
      makePost({ id: 2, scheduled_at: '2026-11-30T17:30:00Z' }), // Tue 00:30 VN (UTC still Monday)
      makePost({ id: 3, scheduled_at: '2026-11-29T16:59:00Z' }), // Sun 29/11 23:59 VN → previous week, dropped
      makePost({ id: 4, scheduled_at: '2026-12-01T00:00:00' }), // naive = UTC → Tue 07:00 VN
    ];
    const g = groupByVnDay(posts, weekStart);
    expect(Array.from(g.keys())).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(g.get('2026-11-30')!.map((p) => p.id)).toEqual([1]);
    expect(g.get('2026-12-01')!.map((p) => p.id)).toEqual([2, 4]);
    expect(Array.from(g.values()).flat().map((p) => p.id)).not.toContain(3);
  });

  it('renders cards in the right day column and queries /calendar with +07:00 bounds', async () => {
    const admin = { id: 1, email: 'admin@2ly.vn', full_name: 'Admin', roles: ['admin'], active: true, last_login_at: null, version: 1 };
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input) => {
        const url = String(input);
        calls.push(url);
        const path = url.replace('/api/v1', '').split('?')[0];
        let body: unknown = { code: 'not_found', message: 'nf', request_id: null, details: null };
        if (path === '/auth/refresh') body = { access_token: 't', expires_in: 900 };
        else if (path === '/me') body = admin;
        else if (path === '/system/info') body = { app_env: 'production', version: '0.3.0', timezone: 'Asia/Ho_Chi_Minh', demo_mode: false, allowed_website_domains: [] };
        else if (path === '/settings/global-stop') body = { paused: false, reason: null, updated_by: null, updated_at: null };
        else if (path === '/websites') body = page([website]);
        else if (path === '/destinations') body = page([makeDestination()]);
        else if (path === '/calendar') {
          body = [
            makePost({ id: 1, status: 'SCHEDULED', scheduled_at: '2026-11-30T16:30:00Z' }),
            makePost({ id: 2, status: 'APPROVED', scheduled_at: '2026-11-30T17:30:00Z' }),
          ];
        }
        return Promise.resolve(json(body));
      }),
    );
    render(
      <MemoryRouter initialEntries={['/calendar?week=2026-12-01']}>
        <App />
      </MemoryRouter>,
    );
    const mon = await screen.findByRole('region', { name: 'Thứ 2 30/11' });
    const tue = screen.getByRole('region', { name: 'Thứ 3 01/12' });
    expect(await within(mon).findByText('23:30')).toBeInTheDocument();
    expect(within(tue).getByText('00:30')).toBeInTheDocument();
    expect(within(mon).queryByText('00:30')).not.toBeInTheDocument();
    expect(within(tue).getByRole('link', { name: /00:30/ })).toHaveAttribute('href', '/posts/2');
    expect(within(tue).getByRole('button', { name: 'Đổi giờ' })).toBeInTheDocument();
    const calUrl = calls.find((u) => u.startsWith('/api/v1/calendar'))!;
    const qs = new URLSearchParams(calUrl.split('?')[1]);
    expect(qs.get('start')).toBe('2026-11-30T00:00:00+07:00');
    expect(qs.get('end')).toBe('2026-12-07T00:00:00+07:00');
    vi.unstubAllGlobals();
  });
});

/* ---------------------------------------------------------------- allocation */

describe('Campaign allocation inputs → allocation_json', () => {
  it('maps % inputs to {website_id: int}, dropping blanks and rejecting bad values', () => {
    expect(inputsToAllocation({ '1': '60', '2': ' 40 ', '3': '' })).toEqual({ '1': 60, '2': 40 });
    expect(() => inputsToAllocation({ '1': '101' })).toThrow(/0-100/);
    expect(() => inputsToAllocation({ '1': '12.5' })).toThrow(/0-100/);
    expect(() => inputsToAllocation({ '1': '-1' })).toThrow(/0-100/);
    expect(allocationToInputs({ '1': 60, '2': 40 })).toEqual({ '1': '60', '2': '40' });
  });

  it('builds create/patch payloads with allocation_json and +07:00 datetimes', () => {
    const f = {
      ...campaignToForm(),
      name: 'Tết',
      slug: 'tet-2027',
      brand_id: '1',
      start_at: '2027-01-20T00:00',
      end_at: '2027-02-10T23:59',
      allocation: { '1': '70', '2': '30' },
      cost_budget: '',
    };
    expect(buildCampaignCreate(f)).toEqual({
      name: 'Tết',
      slug: 'tet-2027',
      brand_id: 1,
      start_at: '2027-01-20T00:00:00+07:00',
      end_at: '2027-02-10T23:59:00+07:00',
      allocation_json: { '1': 70, '2': 30 },
      audience: '',
      cost_budget: null,
      currency: 'VND',
      notes: '',
    });
    const initial = campaignToForm(makeCampaign());
    expect(buildCampaignPatch(initial, { ...initial, allocation: { '1': '50', '2': '50' } }, 1)).toEqual({
      version: 1,
      allocation_json: { '1': 50, '2': 50 },
    });
    expect(buildCampaignPatch(initial, { ...initial }, 1)).toEqual({ version: 1 });
  });

  it('renders one % input per (non-alias) website and reports the total', async () => {
    const user = userEvent.setup();
    let value: Record<string, string> = {};
    const alias: Website = { ...website, id: 9, domain: 'alias.vn', canonical_website_id: 1 };
    const { rerender } = render(
      <AllocationInputsField websites={[website, website2, alias]} value={value} onChange={(v) => (value = v)} />,
    );
    expect(screen.queryByLabelText('Tỉ lệ % cho alias.vn')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Tỉ lệ % cho example.vn'), '6');
    expect(value).toEqual({ '1': '6' });
    value = { '1': '60', '2': '40' };
    rerender(<AllocationInputsField websites={[website, website2, alias]} value={value} onChange={(v) => (value = v)} />);
    expect(screen.getByText(/Tổng: 100%/)).toBeInTheDocument();
    expect(inputsToAllocation(value)).toEqual({ '1': 60, '2': 40 });
  });
});
