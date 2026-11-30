import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { buildCampaignCreate, CampaignFormDialog } from '../components/CampaignForm';
import { CampaignStatusBadge, nameOf } from '../components/content';
import { Empty, ErrorBox, Loading, PageHeader, Pagination } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { formatMoney } from '../lib/format';
import { CAMPAIGN_STATUS_LABELS, label } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import { useIdempotencyKey } from '../lib/useIdempotencyKey';
import { CAMPAIGN_STATUSES } from '../types/api';

const PAGE_SIZE = 25;

export function CampaignsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const list = useAsync(() => api.campaigns({ status, page, page_size: PAGE_SIZE }), [status, page]);
  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allBrands()]), []);
  const [websites, brands] = refs.data ?? [[], []];
  const brandById = new Map(brands.map((b) => [b.id, b]));
  const [creating, setCreating] = useState(false);
  const keyFor = useIdempotencyKey();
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

  const data = list.data;
  return (
    <>
      <PageHeader
        title="Campaigns"
        actions={
          canEdit && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!refs.data}
              onClick={() => setCreating(true)}
            >
              + Tạo chiến dịch
            </button>
          )
        }
      />
      <div className="filters">
        <div className="field">
          <label htmlFor="cf-status">Trạng thái</label>
          <select id="cf-status" value={status} onChange={(e) => update({ status: e.target.value })}>
            <option value="">Tất cả</option>
            {CAMPAIGN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(CAMPAIGN_STATUS_LABELS, s)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <ErrorBox error={refs.error} onRetry={refs.reload} />
      {list.loading && !data && <Loading />}
      <ErrorBox error={list.error} onRetry={list.reload} />
      {data && data.items.length === 0 && <Empty>Chưa có chiến dịch nào.</Empty>}
      {data && data.items.length > 0 && (
        <>
          <div className={list.loading ? 'table-wrap is-loading' : 'table-wrap'} aria-busy={list.loading}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Chiến dịch</th>
                  <th scope="col">Brand</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Thời gian</th>
                  <th scope="col">Ngân sách</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link to={`/campaigns/${c.id}`}>{c.name}</Link>
                      <div className="muted small mono">{c.slug}</div>
                    </td>
                    <td>{c.brand_id ? nameOf(brandById, c.brand_id, (b) => b.name) : 'Nhiều brand'}</td>
                    <td>
                      <CampaignStatusBadge status={c.status} />
                    </td>
                    <td className="small">
                      {formatVN(c.start_at)} → {formatVN(c.end_at)}
                    </td>
                    <td>{formatMoney(c.cost_budget, c.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => update({ page: String(p) })} />
        </>
      )}
      {creating && (
        <CampaignFormDialog
          websites={websites}
          brands={brands}
          onClose={() => setCreating(false)}
          onSubmit={async (_initial, f) => {
            const body = buildCampaignCreate(f);
            const created = await api.createCampaign(body, keyFor(body));
            setCreating(false);
            navigate(`/campaigns/${created.id}`);
          }}
        />
      )}
    </>
  );
}
