import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { Badge, Empty, EligibilityList, ErrorBox, ExtLink, Loading, PageHeader, Pagination, StatusBadge } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { label, VOUCHER_STATUS_LABELS } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import { VOUCHER_STATUSES, type VoucherSort } from '../types/api';

const PAGE_SIZE = 25;
const SORTS: { value: VoucherSort; label: string }[] = [
  { value: '-created_at', label: 'Mới tạo trước' },
  { value: 'expires_at', label: 'Hết hạn sớm trước' },
  { value: 'title', label: 'Tiêu đề A→Z' },
];

export function VouchersPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const website_id = params.get('website_id') ?? '';
  const brand_id = params.get('brand_id') ?? '';
  const status = params.get('status') ?? '';
  const q = params.get('q') ?? '';
  const sort = (params.get('sort') as VoucherSort | null) ?? '-created_at';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const [qInput, setQInput] = useState(q);
  useEffect(() => setQInput(q), [q]);

  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allBrands()]), []);
  const list = useAsync(
    () => api.vouchers({ website_id, brand_id, status, q, sort, page, page_size: PAGE_SIZE }),
    [website_id, brand_id, status, q, sort, page],
  );
  const [websites, brands] = refs.data ?? [[], []];
  const siteById = new Map(websites.map((w) => [w.id, w]));
  const brandById = new Map(brands.map((b) => [b.id, b]));
  const canEdit = hasRole(user, 'editor');

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next);
  };

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    update({ q: qInput.trim() });
  };

  const data = list.data;
  return (
    <>
      <PageHeader
        title="Vouchers"
        actions={
          canEdit && (
            <>
              <Link className="btn" to="/vouchers/import">
                Nhập CSV
              </Link>
              <Link className="btn btn-primary" to="/vouchers/new">
                + Thêm voucher
              </Link>
            </>
          )
        }
      />
      <form className="filters" role="search" onSubmit={onSearch}>
        <div className="field">
          <label htmlFor="f-website">Website</label>
          <select id="f-website" value={website_id} onChange={(e) => update({ website_id: e.target.value })}>
            <option value="">Tất cả</option>
            {websites.map((w) => (
              <option key={w.id} value={w.id}>
                {w.domain}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-brand">Brand</label>
          <select id="f-brand" value={brand_id} onChange={(e) => update({ brand_id: e.target.value })}>
            <option value="">Tất cả</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-status">Trạng thái</label>
          <select id="f-status" value={status} onChange={(e) => update({ status: e.target.value })}>
            <option value="">Tất cả</option>
            {VOUCHER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(VOUCHER_STATUS_LABELS, s)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-sort">Sắp xếp</label>
          <select id="f-sort" value={sort} onChange={(e) => update({ sort: e.target.value === '-created_at' ? '' : e.target.value })}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field field-grow">
          <label htmlFor="f-q">Tìm</label>
          <input
            id="f-q"
            type="search"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Tiêu đề, external_id, offer_key"
            maxLength={100}
          />
        </div>
        <button type="submit" className="btn">
          Lọc
        </button>
        {(website_id || brand_id || status || q || params.get('sort')) && (
          <button type="button" className="btn btn-link" onClick={() => setParams(new URLSearchParams())}>
            Xóa lọc
          </button>
        )}
      </form>
      <ErrorBox error={refs.error} onRetry={refs.reload} />
      {list.loading && !data && <Loading />}
      <ErrorBox error={list.error} onRetry={list.reload} />
      {data && data.items.length === 0 && <Empty>Không có voucher phù hợp bộ lọc.</Empty>}
      {data && data.items.length > 0 && (
        <>
          <div className={list.loading ? 'table-wrap is-loading' : 'table-wrap'} aria-busy={list.loading}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Voucher</th>
                  <th scope="col">Website / Brand</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Hết hạn</th>
                  <th scope="col">Nguồn / Xác minh</th>
                  <th scope="col">Điều kiện đăng</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <Link to={`/vouchers/${v.id}`}>{v.title}</Link>
                      <div className="muted small">
                        #{v.id}
                        {v.external_id && <> · {v.external_id}</>}
                        {v.is_demo && (
                          <>
                            {' '}
                            <Badge tone="badge-amber">demo</Badge>
                          </>
                        )}
                      </div>
                    </td>
                    <td>
                      {siteById.get(v.website_id)?.domain ?? `#${v.website_id}`}
                      <div className="muted small">{brandById.get(v.brand_id)?.name ?? `#${v.brand_id}`}</div>
                    </td>
                    <td>
                      <StatusBadge status={v.status} />
                      {v.stale && (
                        <div>
                          <Badge tone="badge-amber" title="Nguồn đồng bộ chưa được xác nhận lại trong thời gian quy định">
                            stale
                          </Badge>
                        </div>
                      )}
                    </td>
                    <td>{formatVN(v.expires_at)}</td>
                    <td className="small">
                      <div className="truncate">
                        <ExtLink href={v.source_url} />
                      </div>
                      {v.source_provider && <div className="muted">Nguồn: {v.source_provider}</div>}
                      {v.affiliate_url && (
                        <div className="truncate">
                          <ExtLink href={v.affiliate_url}>affiliate</ExtLink>
                        </div>
                      )}
                      <div className="muted">Xác minh: {formatVN(v.verified_at)}</div>
                    </td>
                    <td>
                      <EligibilityList reasons={v.eligibility} compact />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => update({ page: String(p) })} />
        </>
      )}
    </>
  );
}
