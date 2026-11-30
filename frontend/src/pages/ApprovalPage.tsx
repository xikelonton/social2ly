import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { BannerImage, ReasonDialog, ReasonList } from '../components/content';
import { Empty, ErrorBox, ExtLink, Loading, PageHeader, Pagination } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { CHANNEL_LABELS, label } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import type { Post } from '../types/api';

const PAGE_SIZE = 10;

export function ApprovalPage() {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const list = useAsync(() => api.posts({ status: 'IN_REVIEW', page, page_size: PAGE_SIZE, with_guard: true }), [page]);
  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allDestinations()]), []);
  const [websites, dests] = refs.data ?? [[], []];
  const siteById = new Map(websites.map((w) => [w.id, w]));
  const destById = new Map(dests.map((d) => [d.id, d]));
  const [busyId, setBusyId] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<number, unknown>>({});
  const [rejecting, setRejecting] = useState<Post | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const canReview = hasRole(user, 'reviewer');

  const approve = async (p: Post) => {
    setBusyId(p.id);
    setErrors((e) => ({ ...e, [p.id]: null }));
    try {
      await api.approvePost(p.id, p.version);
      setFlash(`Đã duyệt bài #${p.id}.`);
      list.reload();
    } catch (err) {
      setErrors((e) => ({ ...e, [p.id]: err }));
    } finally {
      setBusyId(null);
    }
  };

  const data = list.data;
  return (
    <>
      <PageHeader title="Approval — Chờ duyệt">
        <p className="muted">
          Kiểm tra nội dung, link và banner trước khi duyệt. Bạn <strong>không thể duyệt bài do chính mình tạo</strong> (máy chủ
          trả lỗi 403).
        </p>
      </PageHeader>
      {!canReview && (
        <div className="alert alert-warn" role="note">
          Tài khoản không có vai trò Duyệt — chỉ xem được hàng đợi.
        </div>
      )}
      {flash && (
        <div className="alert alert-success" role="status">
          {flash}
        </div>
      )}
      <ErrorBox error={refs.error} onRetry={refs.reload} />
      {list.loading && !data && <Loading />}
      <ErrorBox error={list.error} onRetry={list.reload} />
      {data && data.items.length === 0 && <Empty>Không có bài nào đang chờ duyệt.</Empty>}
      {data && data.items.length > 0 && (
        <>
          <div className="review-list">
            {data.items.map((p) => {
              const d = destById.get(p.destination_id);
              const own = !!user && p.created_by === user.id;
              return (
                <article key={p.id} className="card review-card" aria-labelledby={`rv-${p.id}`}>
                  <header className="review-head">
                    <h2 id={`rv-${p.id}`}>
                      <Link to={`/posts/${p.id}`}>Bài #{p.id}</Link>
                      {p.headline && <span className="muted"> — {p.headline}</span>}
                    </h2>
                    <div className="muted small">
                      {d ? `${d.name} (${label(CHANNEL_LABELS, d.channel)})` : `Nhóm #${p.destination_id}`} ·{' '}
                      {siteById.get(p.website_id)?.domain ?? `#${p.website_id}`} · Lịch đề xuất {formatVN(p.scheduled_at)}
                    </div>
                  </header>
                  <div className="review-body">
                    <div>
                      <pre className="post-body">{p.body}</pre>
                      <div className="small break">
                        Link: <ExtLink href={p.link_url} />
                      </div>
                    </div>
                    {p.media_id && <BannerImage mediaId={p.media_id} alt={`Banner bài #${p.id}`} className="banner-img banner-thumb" />}
                  </div>
                  <ReasonList reasons={p.guard} />
                  <ErrorBox error={errors[p.id]} />
                  {canReview && (
                    <div className="form-actions">
                      {own && <span className="muted small">Bài do bạn tạo — cần người khác duyệt.</span>}
                      <button type="button" className="btn btn-danger" disabled={busyId === p.id} onClick={() => setRejecting(p)}>
                        Từ chối
                      </button>
                      <button type="button" className="btn btn-primary" disabled={busyId === p.id} onClick={() => void approve(p)}>
                        {busyId === p.id ? 'Đang duyệt…' : 'Duyệt'}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
        </>
      )}
      {rejecting && (
        <ReasonDialog
          title={`Từ chối bài #${rejecting.id}`}
          confirmLabel="Từ chối"
          onClose={() => setRejecting(null)}
          onSubmit={async (reason) => {
            await api.rejectPost(rejecting.id, rejecting.version, reason);
            setRejecting(null);
            setFlash(`Đã từ chối bài #${rejecting.id}.`);
            list.reload();
          }}
        />
      )}
    </>
  );
}
