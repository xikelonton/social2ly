import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { PermissionBadge } from '../components/content';
import { CredentialSection, PauseControls } from '../components/DestinationOps';
import { Badge, ErrorBox, ExtLink, Loading, PageHeader } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { CHANNEL_LABELS, label } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import type { Destination } from '../types/api';
import { DestinationForm, VerifyDestinationDialog } from './DestinationsPage';

export function DestinationDetailPage() {
  const { id } = useParams();
  const destId = Number(id);
  const { user } = useAuth();
  const dest = useAsync(() => api.destination(destId), [destId]);
  const [dialog, setDialog] = useState<'edit' | 'verify' | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  if (!Number.isInteger(destId) || destId <= 0) return <ErrorBox error={new Error('Mã kênh không hợp lệ')} />;

  const d = dest.data;
  const canManage = hasRole(user, 'operator', 'editor');
  const isAdmin = hasRole(user, 'admin');

  const changed = (nd: Destination, msg: string) => {
    dest.setData(nd);
    setFlash(msg);
  };
  const dialogDone = (c: boolean, msg: string) => {
    setDialog(null);
    if (c) {
      setFlash(msg);
      dest.reload();
    }
  };

  return (
    <>
      <PageHeader
        title={d ? d.name : 'Nhóm/kênh'}
        actions={
          d &&
          canManage && (
            <>
              <button type="button" className="btn" onClick={() => setDialog('edit')}>
                Sửa
              </button>
              <button type="button" className="btn" onClick={() => setDialog('verify')}>
                {d.permission_status === 'allowed' ? 'Xác minh lại' : 'Xác minh'}
              </button>
            </>
          )
        }
      >
        <p>
          <Link to="/destinations">‹ Groups/Channels</Link>
        </p>
      </PageHeader>
      {flash && (
        <div className="alert alert-success" role="status">
          {flash}
        </div>
      )}
      {dest.loading && !d && <Loading />}
      <ErrorBox error={dest.error} onRetry={dest.reload} />
      {d && (
        <>
          <section className="card action-bar" aria-label="Trạng thái kênh">
            <div className="action-status">
              <PermissionBadge status={d.permission_status} />
              {!d.enabled && <Badge tone="badge-dark">đang tắt</Badge>}
              {d.paused_reason && <Badge tone="badge-amber">tạm dừng</Badge>}
            </div>
            <PauseControls destination={d} canManage={canManage} onChanged={changed} />
          </section>
          <div className="detail-grid">
            <section className="card" aria-labelledby="dd-info">
              <h2 id="dd-info">Thông tin</h2>
              <dl className="dl">
                <dt>Kênh</dt>
                <dd>{label(CHANNEL_LABELS, d.channel)}</dd>
                <dt>ID ngoài</dt>
                <dd className="mono small break">{d.external_id}</dd>
                <dt>URL</dt>
                <dd className="break">
                  <ExtLink href={d.url} />
                </dd>
                <dt>Giới hạn</dt>
                <dd>
                  {d.max_posts_per_window} bài / {d.window_minutes} phút · chống trùng {d.dedup_window_days} ngày
                </dd>
                <dt>Brand</dt>
                <dd>{d.allowed_brand_slugs.length ? d.allowed_brand_slugs.join(', ') : 'Mọi brand'}</dd>
                <dt>Xác minh</dt>
                <dd>
                  {formatVN(d.checked_at)}
                  {d.evidence_ref && (
                    <div className="break small">
                      <ExtLink href={d.evidence_ref}>{d.evidence_ref}</ExtLink>
                    </div>
                  )}
                </dd>
                {d.revoked_reason && (
                  <>
                    <dt>Lý do thu hồi</dt>
                    <dd>{d.revoked_reason}</dd>
                  </>
                )}
                <dt>Version</dt>
                <dd>{d.version}</dd>
              </dl>
              {d.rules_text && (
                <>
                  <h3>Nội quy</h3>
                  <p className="pre-line small">{d.rules_text}</p>
                </>
              )}
            </section>
            <CredentialSection destination={d} canManage={isAdmin} onChanged={changed} />
          </div>
        </>
      )}
      {d && dialog === 'edit' && <DestinationForm destination={d} onDone={(c) => dialogDone(c, 'Đã lưu thay đổi.')} />}
      {d && dialog === 'verify' && <VerifyDestinationDialog destination={d} onDone={(c) => dialogDone(c, 'Đã ghi nhận xác minh.')} />}
    </>
  );
}
