import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '../api/client';
import { CSV_COLUMNS, csvTemplate } from '../lib/csv';
import { safeRedirectPath } from '../lib/roles';
import { snapshotDiff } from '../pages/VoucherDetailPage';
import { VoucherImportPage } from '../pages/VoucherImportPage';
import type { CsvPreview } from '../types/api';
import { CsvPreviewTable } from './CsvPreviewTable';
import { EligibilityList, ErrorBox } from './ui';
import { ApiError } from '../api/client';

describe('EligibilityList', () => {
  it('renders Vietnamese labels for eligibility codes', () => {
    render(
      <EligibilityList
        reasons={['status_unverified', 'expired', 'stale_source', 'website_disabled', 'global_pause', 'demo_never_published', 'not_started', 'missing_required_fields']}
      />,
    );
    expect(screen.getByText('Chưa xác minh')).toBeInTheDocument();
    expect(screen.getByText('Đã hết hạn hoặc thiếu hạn dùng')).toBeInTheDocument();
    expect(screen.getByText('Nguồn đồng bộ đã cũ (quá hạn kiểm tra)')).toBeInTheDocument();
    expect(screen.getByText('Website đang tắt')).toBeInTheDocument();
    expect(screen.getByText('Đang dừng khẩn cấp toàn hệ thống')).toBeInTheDocument();
    expect(screen.getByText('Voucher demo — không bao giờ được đăng thật')).toBeInTheDocument();
    expect(screen.getByText('Chưa đến thời gian bắt đầu')).toBeInTheDocument();
    expect(screen.getByText(/Thiếu trường bắt buộc/)).toBeInTheDocument();
  });

  it('shows unknown codes verbatim and an OK badge when eligible', () => {
    const { rerender } = render(<EligibilityList reasons={['something_new']} />);
    expect(screen.getByText('something_new')).toBeInTheDocument();
    rerender(<EligibilityList reasons={[]} />);
    expect(screen.getByText('Đủ điều kiện')).toBeInTheDocument();
  });
});

describe('ErrorBox', () => {
  it('shows message, field details and request id', () => {
    const err = new ApiError(422, 'invalid', 'Voucher không hợp lệ', 'req-42', [
      { field: 'source_url', code: 'host_not_allowed', message: 'phải là HTTPS thuộc domain' },
    ]);
    render(<ErrorBox error={err} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Voucher không hợp lệ');
    expect(screen.getByText('URL nguồn: phải là HTTPS thuộc domain')).toBeInTheDocument();
    expect(screen.getByText(/req-42/)).toBeInTheDocument();
  });

  it('tells the user to reload on version_conflict', () => {
    render(<ErrorBox error={new ApiError(409, 'version_conflict', 'Dữ liệu đã bị thay đổi', null)} onRetry={() => {}} />);
    expect(screen.getByText(/Hãy tải lại/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tải lại' })).toBeInTheDocument();
  });
});

describe('CsvPreviewTable', () => {
  it('renders per-row errors and actions', () => {
    render(
      <CsvPreviewTable
        rows={[
          { line: 2, action: 'create', errors: [], status_after: 'unverified', external_id: 'A1', title: 'Giảm 20%' },
          {
            line: 3,
            action: 'create',
            errors: [{ field: 'brand_slug', code: 'unknown', message: 'Brand chưa tồn tại' }],
            status_after: null,
            external_id: 'A2',
            title: 'Bad',
          },
        ]}
      />,
    );
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]!).getByText('Tạo mới')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Chưa xác minh')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Lỗi')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Brand chưa tồn tại')).toBeInTheDocument();
    expect(rows[2]).toHaveClass('row-error');
  });
});

describe('VoucherImportPage', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('tok');
  });
  afterEach(() => vi.unstubAllGlobals());

  const preview = (invalid: number): CsvPreview => ({
    mode: 'preview',
    summary: { total: 2, valid: 2 - invalid, invalid, create: 2 - invalid, update: 0, unchanged: 0 },
    rows: [
      { line: 2, action: 'create', errors: [], status_after: 'unverified', external_id: 'A1', title: 'OK' },
      {
        line: 3,
        action: 'create',
        errors: invalid ? [{ field: 'expires_at', code: 'invalid_datetime', message: 'Thời gian phải có múi giờ' }] : [],
        status_after: invalid ? null : 'unverified',
        external_id: 'A2',
        title: 'Row 3',
      },
    ],
  });

  async function uploadAndPreview() {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <VoucherImportPage />
      </MemoryRouter>,
    );
    const file = new File([csvTemplate()], 'v.csv', { type: 'text/csv' });
    await user.upload(screen.getByLabelText(/File CSV/), file);
    await user.click(screen.getByRole('button', { name: 'Xem trước' }));
    return user;
  }

  it('disables Import while preview has errors', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(preview(1)), { status: 200 }));
    await uploadAndPreview();
    expect(await screen.findByText('Thời gian phải có múi giờ')).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/v1/vouchers/import?mode=preview');
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
  });

  it('commits with mode=commit and an Idempotency-Key header', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify(preview(0)), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ mode: 'commit', summary: preview(0).summary, created_ids: [1, 2], updated_ids: [] }), { status: 200 }),
      );
    const user = await uploadAndPreview();
    const btn = await screen.findByRole('button', { name: 'Import' });
    expect(btn).toBeEnabled();
    await user.click(btn);
    expect(await screen.findByText(/tạo mới 2/)).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/vouchers/import?mode=commit');
    const key = (init.headers as Record<string, string>)['Idempotency-Key'];
    expect(key).toMatch(/^[0-9a-f-]{32,36}$/);
    expect(init.body).toBeInstanceOf(FormData);
  });
});

describe('helpers', () => {
  it('CSV template header matches backend COLUMNS exactly', () => {
    expect(csvTemplate().replace('﻿', '').trim()).toBe(
      'website_domain,brand_slug,external_id,title,description,conditions,source_url,landing_url,starts_at,expires_at,commission_amount,currency',
    );
    expect(CSV_COLUMNS).toHaveLength(12);
  });

  it('snapshotDiff lists only changed fields', () => {
    expect(snapshotDiff({ title: 'A', currency: 'VND' }, { title: 'B', currency: 'VND' })).toEqual([
      { field: 'title', from: 'A', to: 'B' },
    ]);
    expect(snapshotDiff(null, { title: 'A' })).toEqual([]);
  });

  it('safeRedirectPath blocks external / protocol-relative targets', () => {
    expect(safeRedirectPath('/vouchers?status=verified')).toBe('/vouchers?status=verified');
    expect(safeRedirectPath('//evil.example')).toBe('/');
    expect(safeRedirectPath('/\\evil.example')).toBe('/');
    expect(safeRedirectPath('https://evil.example')).toBe('/');
    expect(safeRedirectPath(undefined)).toBe('/');
  });
});
