import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { notifyNotificationsChanged } from '../components/NotificationBell';
import { Badge, Empty, ErrorBox, Loading, PageHeader, Pagination } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { label, NOTIFICATION_KIND_LABELS, SEVERITY_LABELS } from '../lib/labels';
import { useAsync } from '../lib/useAsync';
import type { Notification } from '../types/api';

const PAGE_SIZE = 25;

const SEVERITY_TONE: Record<string, string> = {
  info: 'badge-blue',
  warning: 'badge-amber',
  critical: 'badge-red',
};

/** In-app link for the object a notification refers to (null when there is no page for it). */
export function notificationLink(n: Pick<Notification, 'object_type' | 'object_id'>): { to: string; text: string } | null {
  const id = n.object_id;
  switch (n.object_type) {
    case 'post':
      return id ? { to: `/posts/${encodeURIComponent(id)}`, text: `Bài #${id}` } : null;
    case 'voucher':
      return id ? { to: `/vouchers/${encodeURIComponent(id)}`, text: `Voucher #${id}` } : null;
    case 'destination':
      return id ? { to: `/destinations/${encodeURIComponent(id)}`, text: `Kênh #${id}` } : null;
    case 'queue':
      return { to: '/assistant', text: 'Mở Publish Queue' };
    default:
      return null;
  }
}

export function NotificationsPage() {
  const [params, setParams] = useSearchParams();
  const unackedOnly = params.get('all') !== '1';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const list = useAsync(
    () => api.notifications({ unacked: unackedOnly ? true : undefined, page, page_size: PAGE_SIZE }),
    [unackedOnly, page],
  );
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);

  const setFilter = (all: boolean) => {
    const next = new URLSearchParams(params);
    if (all) next.set('all', '1');
    else next.delete('all');
    next.delete('page');
    setParams(next);
  };

  const ack = async (n: Notification) => {
    setBusy(n.id);
    setError(null);
    try {
      await api.ackNotification(n.id);
      notifyNotificationsChanged();
      list.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const data = list.data;
  return (
    <>
      <PageHeader
        title="Thông báo"
        actions={
          <button type="button" className="btn" onClick={list.reload} disabled={list.loading}>
            Làm mới
          </button>
        }
      >
        <p className="muted">Bài đăng thất bại / chưa rõ kết quả, kênh lỗi token, voucher và token sắp hết hạn, bài đến lượt đăng thủ công.</p>
      </PageHeader>
      <div className="filters" role="group" aria-label="Lọc thông báo">
        <div className="field field-check">
          <label>
            <input type="checkbox" checked={unackedOnly} onChange={(e) => setFilter(!e.target.checked)} />
            Chỉ hiện chưa xem
          </label>
        </div>
      </div>
      <ErrorBox error={error} title="Không đánh dấu được" />
      {list.loading && !data && <Loading />}
      <ErrorBox error={list.error} onRetry={list.reload} />
      {data && data.items.length === 0 && <Empty>{unackedOnly ? 'Không có thông báo chưa xem.' : 'Chưa có thông báo nào.'}</Empty>}
      {data && data.items.length > 0 && (
        <>
          <ul className="notif-list" aria-busy={list.loading}>
            {data.items.map((n) => {
              const link = notificationLink(n);
              const cls = ['notif-item', n.acknowledged_at ? '' : 'is-unacked', n.severity === 'critical' ? 'is-critical' : '']
                .filter(Boolean)
                .join(' ');
              return (
                <li key={n.id} className={cls}>
                  <div className="notif-main">
                    <div>
                      <Badge tone={SEVERITY_TONE[n.severity] ?? 'badge-gray'}>{label(SEVERITY_LABELS, n.severity)}</Badge>{' '}
                      <span className="muted small">
                        {label(NOTIFICATION_KIND_LABELS, n.kind)} · {formatVN(n.created_at)}
                      </span>
                    </div>
                    <div className="notif-title">{n.title}</div>
                    {n.body && <div className="small pre-line">{n.body}</div>}
                    {link && (
                      <div className="small">
                        <Link to={link.to}>{link.text}</Link>
                      </div>
                    )}
                  </div>
                  <div>
                    {n.acknowledged_at ? (
                      <span className="muted small">Đã xem {formatVN(n.acknowledged_at)}</span>
                    ) : (
                      <button type="button" className="btn btn-small" onClick={() => void ack(n)} disabled={busy !== null}>
                        {busy === n.id ? 'Đang lưu…' : 'Đã xem'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <Pagination
            page={data.page}
            pageSize={data.page_size}
            total={data.total}
            onPage={(p) => {
              const next = new URLSearchParams(params);
              next.set('page', String(p));
              setParams(next);
            }}
          />
        </>
      )}
    </>
  );
}
