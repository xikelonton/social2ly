import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { BannerImage, PostStatusBadge, ReasonDialog, ReasonList } from '../components/content';
import { AttemptsTable, ReconcileDialog, RetryDialog } from '../components/PublishOps';
import { ScheduleDialog } from '../components/ScheduleDialog';
import { Badge, Empty, ErrorBox, ExtLink, Field, Loading, Modal, PageHeader } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { APPROVAL_DECISION_LABELS, CHANNEL_LABELS, CONTENT_TYPE_LABELS, label, OUTCOME_LABELS } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import { BANNER_SIZES, type BannerSize, type Post } from '../types/api';

const EDITABLE = new Set(['DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'REJECTED']);
const APPROVED_LIKE = new Set(['APPROVED', 'SCHEDULED', 'MANUAL_READY']);
const NOT_CANCELLABLE = new Set(['PUBLISHED', 'MANUAL_REPORTED', 'CANCELLED', 'REJECTED', 'EXPIRED', 'FAILED', 'PUBLISHING', 'UNKNOWN']);

function EditBodyDialog({ post, onDone, onClose }: { post: Post; onDone: (p: Post) => void; onClose: () => void }) {
  const [headline, setHeadline] = useState(post.headline);
  const [body, setBody] = useState(post.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const patch: { version: number; body?: string; headline?: string } = { version: post.version };
    if (body !== post.body) patch.body = body;
    if (headline !== post.headline) patch.headline = headline;
    if (Object.keys(patch).length === 1) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDone(await api.patchPost(post.id, patch));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Modal title={`Sửa nội dung bài #${post.id}`} onClose={onClose} wide>
      <form onSubmit={submit}>
        {post.status !== 'DRAFT' && (
          <div className="alert alert-warn" role="note">
            Sửa nội dung sẽ <strong>gỡ duyệt</strong> và đưa bài về <strong>Nháp</strong>; cần gửi duyệt lại.
          </div>
        )}
        <p className="muted small">
          Giữ nguyên link đích, câu disclosure affiliate và hạn dùng; không thêm con số/claim không có trong dữ kiện voucher.
        </p>
        <ErrorBox error={error} />
        <Field label="Tiêu đề" htmlFor="pe-headline">
          <input id="pe-headline" value={headline} onChange={(e) => setHeadline(e.target.value)} maxLength={255} />
        </Field>
        <Field label="Nội dung" htmlFor="pe-body" required hint={`${body.length}/5000 ký tự`}>
          <textarea id="pe-body" className="mono" rows={14} value={body} onChange={(e) => setBody(e.target.value)} required minLength={10} maxLength={5000} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || body.trim().length < 10}>
            {busy ? 'Đang lưu…' : 'Lưu'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function BannerDialog({ post, onDone, onClose }: { post: Post; onDone: (p: Post) => void; onClose: () => void }) {
  const [size, setSize] = useState<BannerSize>('1080x1080');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await api.createBanner(post.id, post.version, size));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Modal title="Tạo banner" onClose={onClose}>
      <form onSubmit={submit}>
        {post.status !== 'DRAFT' && (
          <div className="alert alert-warn" role="note">
            Đổi banner sẽ <strong>gỡ duyệt</strong> và đưa bài về Nháp.
          </div>
        )}
        <ErrorBox error={error} />
        <Field label="Kích thước" htmlFor="banner-size">
          <select id="banner-size" value={size} onChange={(e) => setSize(e.target.value as BannerSize)}>
            {BANNER_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang tạo…' : 'Tạo banner'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

type DialogKind = 'edit' | 'banner' | 'schedule' | 'reject' | 'revoke' | 'cancel' | 'retry' | 'reconcile' | null;

/** Post statuses that involve the automatic publisher (M3) — attempts are only shown for these or when present. */
const PUBLISH_FLOW = new Set(['PUBLISHING', 'PUBLISHED', 'UNKNOWN', 'FAILED']);

function PublishStatusNote({ status }: { status: string }) {
  if (status === 'PUBLISHING') {
    return (
      <p className="muted small" role="note">
        Đang gửi tới kênh. Nếu kết quả không rõ (timeout/lỗi máy chủ), bài sẽ chuyển sang “Chưa rõ” và cần đối soát thủ công.
      </p>
    );
  }
  if (status === 'UNKNOWN') {
    return (
      <div className="alert alert-warn" role="note">
        <strong>Chưa rõ bài đã lên kênh hay chưa.</strong> Hệ thống không bao giờ tự thử lại bài UNKNOWN (tránh đăng trùng).
        Kiểm tra trên kênh rồi bấm <strong>Đối soát</strong>.
      </div>
    );
  }
  if (status === 'FAILED') {
    return (
      <p className="muted small" role="note">
        Đăng thất bại. “Thử lại” chỉ được chấp nhận khi lần trước chắc chắn chưa đăng (lỗi kết nối, giới hạn tần suất, lỗi token
        đã sửa, hoặc đã đối soát là chưa đăng).
      </p>
    );
  }
  return null;
}

export function PostDetailPage() {
  const { id } = useParams();
  const postId = Number(id);
  const { user } = useAuth();
  const post = useAsync(() => api.post(postId), [postId]);
  const approvals = useAsync(() => api.postApprovals(postId), [postId]);
  const attempts = useAsync(() => api.postAttempts(postId), [postId]);
  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allDestinations(), api.allCampaigns()]), []);
  const p = post.data;
  const media = useAsync(() => (p?.media_id ? api.media(p.media_id) : Promise.resolve(null)), [p?.media_id]);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  if (!Number.isInteger(postId) || postId <= 0) return <ErrorBox error={new Error('Mã bài không hợp lệ')} />;

  const [websites, dests, campaigns] = refs.data ?? [[], [], []];
  const dest = p ? dests.find((d) => d.id === p.destination_id) : undefined;
  const site = p ? websites.find((w) => w.id === p.website_id) : undefined;
  const campaign = p ? campaigns.find((c) => c.id === p.campaign_id) : undefined;
  const isEditor = hasRole(user, 'editor');
  const isReviewer = hasRole(user, 'reviewer');
  const isOwn = !!p && !!user && p.created_by === user.id;

  const updated = (np: Post, msg: string) => {
    post.setData(np);
    approvals.reload();
    attempts.reload();
    setDialog(null);
    setActionError(null);
    setFlash(msg);
  };

  const run = async (name: string, fn: () => Promise<Post>, msg: string) => {
    setBusy(name);
    setActionError(null);
    setFlash(null);
    try {
      updated(await fn(), msg);
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader title={p ? `Bài #${p.id}` : 'Bài đăng'}>
        <p>
          <Link to="/posts">‹ Danh sách bài</Link>
          {campaign && (
            <>
              {' · '}
              <Link to={`/campaigns/${campaign.id}`}>{campaign.name}</Link>
            </>
          )}
        </p>
      </PageHeader>
      {flash && (
        <div className="alert alert-success" role="status">
          {flash}
        </div>
      )}
      {post.loading && !p && <Loading />}
      <ErrorBox error={post.error} onRetry={post.reload} />
      <ErrorBox error={actionError} title="Thao tác không thành công" />
      {p && (
        <section className="card action-bar" aria-label="Thao tác">
          <div className="action-status">
            <PostStatusBadge status={p.status} />
            {p.scheduled_at && <span className="muted small">Lịch: {formatVN(p.scheduled_at)}</span>}
          </div>
          <div className="page-actions">
            {isEditor && EDITABLE.has(p.status) && (
              <>
                <button type="button" className="btn" onClick={() => setDialog('edit')} disabled={!!busy}>
                  Sửa nội dung
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!!busy}
                  onClick={() => void run('regen', () => api.regeneratePost(p.id, p.version), 'Đã tạo lại nội dung từ voucher hiện tại.')}
                >
                  {busy === 'regen' ? 'Đang tạo…' : 'Tạo lại nội dung'}
                </button>
                <button type="button" className="btn" onClick={() => setDialog('banner')} disabled={!!busy}>
                  {p.media_id ? 'Tạo lại banner' : 'Tạo banner'}
                </button>
              </>
            )}
            {isEditor && p.status === 'DRAFT' && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!busy}
                onClick={() => void run('submit', () => api.submitPost(p.id, p.version), 'Đã gửi duyệt.')}
              >
                {busy === 'submit' ? 'Đang gửi…' : 'Gửi duyệt'}
              </button>
            )}
            {isReviewer && p.status === 'IN_REVIEW' && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!!busy}
                title={isOwn ? 'Không được tự duyệt bài do mình tạo' : undefined}
                onClick={() => void run('approve', () => api.approvePost(p.id, p.version), 'Đã duyệt bài.')}
              >
                {busy === 'approve' ? 'Đang duyệt…' : 'Duyệt'}
              </button>
            )}
            {isReviewer && (p.status === 'IN_REVIEW' || p.status === 'APPROVED') && (
              <button type="button" className="btn btn-danger" onClick={() => setDialog('reject')} disabled={!!busy}>
                Từ chối
              </button>
            )}
            {isReviewer && APPROVED_LIKE.has(p.status) && (
              <button type="button" className="btn" onClick={() => setDialog('revoke')} disabled={!!busy}>
                Thu hồi duyệt
              </button>
            )}
            {isEditor && (p.status === 'APPROVED' || p.status === 'SCHEDULED') && (
              <button type="button" className="btn btn-primary" onClick={() => setDialog('schedule')} disabled={!!busy}>
                {p.status === 'SCHEDULED' ? 'Đổi giờ' : 'Lên lịch'}
              </button>
            )}
            {p.status === 'MANUAL_READY' && (
              <Link className="btn" to="/assistant">
                Mở Group Assistant
              </Link>
            )}
            {hasRole(user, 'editor', 'reviewer') && p.status === 'FAILED' && (
              <button type="button" className="btn btn-primary" onClick={() => setDialog('retry')} disabled={!!busy}>
                Thử lại
              </button>
            )}
            {hasRole(user, 'reviewer', 'operator') && p.status === 'UNKNOWN' && (
              <button type="button" className="btn btn-primary" onClick={() => setDialog('reconcile')} disabled={!!busy}>
                Đối soát
              </button>
            )}
            {hasRole(user, 'editor', 'reviewer') && !NOT_CANCELLABLE.has(p.status) && (
              <button type="button" className="btn btn-danger" onClick={() => setDialog('cancel')} disabled={!!busy}>
                Hủy bài
              </button>
            )}
          </div>
          <PublishStatusNote status={p.status} />
          {isReviewer && p.status === 'IN_REVIEW' && isOwn && (
            <p className="muted small">Lưu ý: bạn không thể duyệt bài do chính mình tạo (máy chủ trả lỗi 403).</p>
          )}
        </section>
      )}
      {p && (
        <div className="detail-grid">
          <section className="card">
            <h2>Nội dung</h2>
            {p.headline && <h3 className="post-headline">{p.headline}</h3>}
            <pre className="post-body">{p.body}</pre>
            <dl className="dl">
              <dt>Link đích</dt>
              <dd className="break">
                <ExtLink href={p.link_url} />
              </dd>
              <dt>Loại</dt>
              <dd>{label(CONTENT_TYPE_LABELS, p.content_type)}</dd>
            </dl>
            <h3>Banner</h3>
            {p.media_id ? (
              <>
                <BannerImage mediaId={p.media_id} alt={media.data?.alt_text || `Banner bài #${p.id}`} />
                <div className="muted small">
                  Alt: {media.data?.alt_text || '—'}
                  {media.data && (
                    <>
                      {' '}
                      · {media.data.width}×{media.data.height}
                    </>
                  )}
                </div>
              </>
            ) : (
              <p className="muted">Chưa có banner.</p>
            )}
          </section>
          <section className="card">
            <h2>Điều kiện bước tiếp theo</h2>
            <ReasonList reasons={p.guard} okText="Không có cảnh báo" />
            {p.last_error && (
              <div className="alert alert-warn" role="note">
                {p.last_error}
              </div>
            )}
            <h2>Thông tin</h2>
            <dl className="dl">
              <dt>Nhóm/kênh</dt>
              <dd>
                {dest ? (
                  <>
                    {dest.name} <span className="muted small">({label(CHANNEL_LABELS, dest.channel)})</span>
                  </>
                ) : (
                  `#${p.destination_id}`
                )}
              </dd>
              <dt>Website</dt>
              <dd>{site?.domain ?? `#${p.website_id}`}</dd>
              <dt>Voucher</dt>
              <dd>
                <Link to={`/vouchers/${p.voucher_id}`}>#{p.voucher_id}</Link> <span className="muted small">rev {p.voucher_revision}</span>
              </dd>
              <dt>Lịch đăng</dt>
              <dd>{formatVN(p.scheduled_at)}</dd>
              {p.manual_outcome && (
                <>
                  <dt>Kết quả thủ công</dt>
                  <dd>
                    {label(OUTCOME_LABELS, p.manual_outcome)}{' '}
                    {p.evidence_level && <Badge tone={p.evidence_level === 'verified' ? 'badge-green' : 'badge-amber'}>{p.evidence_level === 'verified' ? 'đã xác minh' : 'tự báo cáo'}</Badge>}
                  </dd>
                  <dt>Permalink</dt>
                  <dd className="break">
                    <ExtLink href={p.permalink} />
                  </dd>
                  <dt>Báo lúc</dt>
                  <dd>{formatVN(p.reported_at)}</dd>
                </>
              )}
              {!p.manual_outcome && (p.external_post_id || p.permalink) && (
                <>
                  <dt>ID bài ngoài</dt>
                  <dd className="mono small break">{p.external_post_id ?? '—'}</dd>
                  <dt>Permalink</dt>
                  <dd className="break">
                    <ExtLink href={p.permalink} />{' '}
                    {p.evidence_level && (
                      <Badge tone={p.evidence_level === 'verified' ? 'badge-green' : 'badge-amber'}>
                        {p.evidence_level === 'verified' ? 'provider xác nhận' : 'đối soát thủ công'}
                      </Badge>
                    )}
                  </dd>
                </>
              )}
              {p.published_at && (
                <>
                  <dt>Đăng lúc</dt>
                  <dd>{formatVN(p.published_at)}</dd>
                </>
              )}
              <dt>Content hash</dt>
              <dd className="mono small break">{p.content_hash}</dd>
              <dt>Tạo lúc</dt>
              <dd>{formatVN(p.created_at)}</dd>
              <dt>Cập nhật</dt>
              <dd>{formatVN(p.updated_at)}</dd>
              <dt>Version</dt>
              <dd>{p.version}</dd>
            </dl>
          </section>
        </div>
      )}
      {p && (
        <section className="card" aria-labelledby="pd-approvals">
          <h2 id="pd-approvals">Lịch sử duyệt</h2>
          {approvals.loading && !approvals.data && <Loading />}
          <ErrorBox error={approvals.error} onRetry={approvals.reload} />
          {approvals.data && approvals.data.length === 0 && <Empty>Chưa có lượt duyệt.</Empty>}
          {approvals.data && approvals.data.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Thời gian</th>
                    <th scope="col">Quyết định</th>
                    <th scope="col">Người duyệt</th>
                    <th scope="col">Lý do</th>
                    <th scope="col">Hash</th>
                  </tr>
                </thead>
                <tbody>
                  {approvals.data.map((a) => (
                    <tr key={a.id}>
                      <td className="nowrap">{formatVN(a.decided_at)}</td>
                      <td>{label(APPROVAL_DECISION_LABELS, a.decision)}</td>
                      <td>{a.reviewer_id ? `#${a.reviewer_id}` : '—'}</td>
                      <td>{a.reason ?? '—'}</td>
                      <td className="mono small">
                        {a.content_hash.slice(0, 12)}
                        {a.content_hash === p.content_hash ? '' : ' (khác bản hiện tại)'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {p && (PUBLISH_FLOW.has(p.status) || (attempts.data?.length ?? 0) > 0) && (
        <section className="card" aria-labelledby="pd-attempts">
          <h2 id="pd-attempts">Lượt đăng tự động</h2>
          {attempts.loading && !attempts.data && <Loading />}
          <ErrorBox error={attempts.error} onRetry={attempts.reload} />
          {attempts.data && attempts.data.length === 0 && <Empty>Chưa có lượt gửi nào tới kênh.</Empty>}
          {attempts.data && attempts.data.length > 0 && <AttemptsTable attempts={attempts.data} />}
        </section>
      )}
      {p && dialog === 'retry' && (
        <RetryDialog post={p} onClose={() => setDialog(null)} onDone={(np) => updated(np, 'Đã đưa bài vào hàng đợi đăng lại.')} />
      )}
      {p && dialog === 'reconcile' && (
        <ReconcileDialog
          post={p}
          channel={dest?.channel}
          externalId={dest?.external_id}
          onClose={() => setDialog(null)}
          onDone={(np) => updated(np, np.status === 'PUBLISHED' ? 'Đã ghi nhận: bài đã đăng.' : 'Đã ghi nhận: bài chưa đăng (chuyển sang Thất bại).')}
        />
      )}
      {p && dialog === 'edit' && <EditBodyDialog post={p} onClose={() => setDialog(null)} onDone={(np) => updated(np, 'Đã lưu nội dung.')} />}
      {p && dialog === 'banner' && <BannerDialog post={p} onClose={() => setDialog(null)} onDone={(np) => updated(np, 'Đã tạo banner.')} />}
      {p && dialog === 'schedule' && (
        <ScheduleDialog post={p} destinationName={dest?.name} onClose={() => setDialog(null)} onDone={(np) => updated(np, 'Đã lên lịch.')} />
      )}
      {p && dialog === 'reject' && (
        <ReasonDialog
          title="Từ chối bài"
          confirmLabel="Từ chối"
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => updated(await api.rejectPost(p.id, p.version, reason), 'Đã từ chối bài.')}
        />
      )}
      {p && dialog === 'revoke' && (
        <ReasonDialog
          title="Thu hồi duyệt"
          message="Bài sẽ quay về Nháp và bị gỡ khỏi lịch đăng."
          confirmLabel="Thu hồi duyệt"
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => updated(await api.revokePostApproval(p.id, p.version, reason), 'Đã thu hồi duyệt.')}
        />
      )}
      {p && dialog === 'cancel' && (
        <ReasonDialog
          title="Hủy bài"
          message="Bài sẽ bị hủy vĩnh viễn và không đăng nữa. Không hoàn tác được."
          confirmLabel="Hủy bài"
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => updated(await api.cancelPost(p.id, p.version, reason), 'Đã hủy bài.')}
        />
      )}
    </>
  );
}
