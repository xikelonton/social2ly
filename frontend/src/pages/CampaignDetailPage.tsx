import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { buildCampaignPatch, CampaignFormDialog } from '../components/CampaignForm';
import { CampaignStatusBadge } from '../components/content';
import { GenerateWizard } from '../components/GenerateWizard';
import { PostsTable } from '../components/PostsTable';
import { ConfirmDialog, Empty, ErrorBox, Loading, PageHeader, Pagination } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { formatMoney } from '../lib/format';
import { CAMPAIGN_STATUS_LABELS, label } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import { CAMPAIGN_STATUSES, type Campaign, type CampaignStatus } from '../types/api';

const PAGE_SIZE = 25;

export function CampaignDetailPage() {
  const { id } = useParams();
  const campaignId = Number(id);
  const { user } = useAuth();
  const campaign = useAsync(() => api.campaign(campaignId), [campaignId]);
  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allBrands(), api.allDestinations()]), []);
  const [page, setPage] = useState(1);
  const posts = useAsync(() => api.posts({ campaign_id: campaignId, page, page_size: PAGE_SIZE, with_guard: true }), [campaignId, page]);
  const [dialog, setDialog] = useState<'edit' | 'generate' | null>(null);
  const [nextStatus, setNextStatus] = useState<CampaignStatus | ''>('');
  const [confirmStatus, setConfirmStatus] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<unknown>(null);
  const [flash, setFlash] = useState<string | null>(null);

  if (!Number.isInteger(campaignId) || campaignId <= 0) return <ErrorBox error={new Error('Mã chiến dịch không hợp lệ')} />;

  const c = campaign.data;
  const [websites, brands, dests] = refs.data ?? [[], [], []];
  const siteById = new Map(websites.map((w) => [w.id, w]));
  const destById = new Map(dests.map((d) => [d.id, d]));
  const brand = c?.brand_id ? brands.find((b) => b.id === c.brand_id) : undefined;
  const canEdit = hasRole(user, 'editor');
  const closed = c?.status === 'ended' || c?.status === 'cancelled';

  const applyStatus = async (s: CampaignStatus, current: Campaign) => {
    setStatusBusy(true);
    setStatusError(null);
    try {
      const updated = await api.patchCampaign(current.id, { version: current.version, status: s });
      campaign.setData(updated);
      setConfirmStatus(false);
      setNextStatus('');
      setFlash(`Đã chuyển trạng thái sang “${label(CAMPAIGN_STATUS_LABELS, s)}”.`);
      if (s === 'cancelled') posts.reload();
    } catch (err) {
      setStatusError(err);
    } finally {
      setStatusBusy(false);
    }
  };

  const allocation = Object.entries(c?.allocation_json ?? {});

  return (
    <>
      <PageHeader
        title={c ? c.name : 'Chiến dịch'}
        actions={
          c &&
          canEdit && (
            <>
              <button type="button" className="btn" disabled={closed || !refs.data} onClick={() => setDialog('edit')}>
                Sửa
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={closed || !refs.data}
                title={closed ? 'Chiến dịch đã kết thúc/hủy' : undefined}
                onClick={() => setDialog('generate')}
              >
                Tạo bài…
              </button>
            </>
          )
        }
      >
        <p>
          <Link to="/campaigns">‹ Danh sách chiến dịch</Link>
        </p>
      </PageHeader>
      {flash && (
        <div className="alert alert-success" role="status">
          {flash}
        </div>
      )}
      {campaign.loading && !c && <Loading />}
      <ErrorBox error={campaign.error} onRetry={campaign.reload} />
      <ErrorBox error={refs.error} onRetry={refs.reload} />
      {c && (
        <div className="detail-grid">
          <section className="card">
            <h2>Thông tin</h2>
            <dl className="dl">
              <dt>Trạng thái</dt>
              <dd>
                <CampaignStatusBadge status={c.status} />
              </dd>
              <dt>Slug</dt>
              <dd className="mono">{c.slug}</dd>
              <dt>Brand</dt>
              <dd>{brand ? `${brand.name} (${brand.slug})` : c.brand_id ? `#${c.brand_id}` : 'Nhiều brand'}</dd>
              <dt>Thời gian</dt>
              <dd>
                {formatVN(c.start_at)} → {formatVN(c.end_at)}
              </dd>
              <dt>Đối tượng</dt>
              <dd>{c.audience || '—'}</dd>
              <dt>Ngân sách</dt>
              <dd>{formatMoney(c.cost_budget, c.currency)}</dd>
              <dt>Phân bổ</dt>
              <dd>
                {allocation.length === 0
                  ? 'Mặc định (trọng số website)'
                  : allocation.map(([wid, w]) => `${siteById.get(Number(wid))?.domain ?? `#${wid}`}: ${String(w)}%`).join(', ')}
              </dd>
              <dt>Ghi chú</dt>
              <dd className="pre-line">{c.notes || '—'}</dd>
            </dl>
          </section>
          {canEdit && (
            <section className="card">
              <h2>Đổi trạng thái</h2>
              {closed ? (
                <p className="muted">Chiến dịch đã kết thúc/hủy, không đổi được trạng thái.</p>
              ) : (
                <>
                  <p className="muted small">Chỉ chiến dịch “Đang chạy” mới lên lịch/đăng được bài. Hủy chiến dịch sẽ hủy mọi bài đang chờ.</p>
                  <ErrorBox error={!confirmStatus ? statusError : null} />
                  <div className="filters">
                    <div className="field">
                      <label htmlFor="cd-status">Trạng thái mới</label>
                      <select id="cd-status" value={nextStatus} onChange={(e) => setNextStatus(e.target.value as CampaignStatus | '')}>
                        <option value="">— Chọn —</option>
                        {CAMPAIGN_STATUSES.filter((s) => s !== c.status).map((s) => (
                          <option key={s} value={s}>
                            {label(CAMPAIGN_STATUS_LABELS, s)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className={nextStatus === 'cancelled' ? 'btn btn-danger' : 'btn btn-primary'}
                      disabled={!nextStatus || statusBusy}
                      onClick={() => {
                        if (!nextStatus) return;
                        if (nextStatus === 'cancelled' || nextStatus === 'ended') setConfirmStatus(true);
                        else void applyStatus(nextStatus, c);
                      }}
                    >
                      {statusBusy ? 'Đang lưu…' : 'Áp dụng'}
                    </button>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      )}
      {c && (
        <section className="card" aria-labelledby="cd-posts">
          <h2 id="cd-posts">Bài của chiến dịch</h2>
          {posts.loading && !posts.data && <Loading />}
          <ErrorBox error={posts.error} onRetry={posts.reload} />
          {posts.data && posts.data.items.length === 0 && <Empty>Chưa có bài. Dùng “Tạo bài…” để sinh nội dung.</Empty>}
          {posts.data && posts.data.items.length > 0 && (
            <>
              <PostsTable posts={posts.data.items} destById={destById} siteById={siteById} loading={posts.loading} />
              <Pagination page={posts.data.page} pageSize={posts.data.page_size} total={posts.data.total} onPage={setPage} />
            </>
          )}
        </section>
      )}
      {c && dialog === 'edit' && (
        <CampaignFormDialog
          campaign={c}
          websites={websites}
          brands={brands}
          onClose={() => setDialog(null)}
          onSubmit={async (initial, f) => {
            const body = buildCampaignPatch(initial, f, c.version);
            if (Object.keys(body).length > 1) {
              campaign.setData(await api.patchCampaign(c.id, body));
              setFlash('Đã lưu thay đổi.');
            }
            setDialog(null);
          }}
        />
      )}
      {c && dialog === 'generate' && (
        <GenerateWizard
          campaign={c}
          websites={websites}
          brands={brands}
          onClose={() => setDialog(null)}
          onGenerated={() => posts.reload()}
        />
      )}
      {c && confirmStatus && nextStatus && (
        <ConfirmDialog
          title={nextStatus === 'cancelled' ? 'Hủy chiến dịch?' : 'Kết thúc chiến dịch?'}
          message={
            nextStatus === 'cancelled' ? (
              <>
                Hủy <strong>{c.name}</strong> sẽ <strong>hủy mọi bài đang chờ</strong> của chiến dịch. Không hoàn tác được.
              </>
            ) : (
              <>
                Kết thúc <strong>{c.name}</strong>? Sau khi kết thúc không đổi được trạng thái nữa.
              </>
            )
          }
          confirmLabel={nextStatus === 'cancelled' ? 'Hủy chiến dịch' : 'Kết thúc'}
          danger
          busy={statusBusy}
          error={statusError}
          onConfirm={() => void applyStatus(nextStatus, c)}
          onCancel={() => setConfirmStatus(false)}
        />
      )}
    </>
  );
}
