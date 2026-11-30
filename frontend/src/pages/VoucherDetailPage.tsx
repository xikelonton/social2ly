import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { fieldErrors } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { buildPatch, VoucherForm } from '../components/VoucherForm';
import { Badge, EligibilityList, Empty, ErrorBox, ExtLink, Field, Loading, Modal, PageHeader, StatusBadge } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { displayValue, formatMoney } from '../lib/format';
import { FIELD_LABELS } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import type { Voucher, VoucherRevision } from '../types/api';

/** Fields whose value changed between two revision snapshots. */
export function snapshotDiff(
  prev: Record<string, unknown> | null,
  cur: Record<string, unknown>,
): { field: string; from: unknown; to: unknown }[] {
  if (!prev) return [];
  const keys = Array.from(new Set([...Object.keys(prev), ...Object.keys(cur)])).sort();
  return keys
    .filter((k) => JSON.stringify(prev[k] ?? null) !== JSON.stringify(cur[k] ?? null))
    .map((k) => ({ field: k, from: prev[k], to: cur[k] }));
}

function snapValue(field: string, v: unknown): string {
  if ((field === 'starts_at' || field === 'expires_at') && typeof v === 'string') return formatVN(v);
  return displayValue(v);
}

function VerifyDialog({ voucher, onDone }: { voucher: Voucher; onDone: (v?: Voucher) => void }) {
  const [evidence, setEvidence] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const errs = fieldErrors(error);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await api.verifyVoucher(voucher.id, voucher.version, evidence.trim(), note.trim() || null));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Xác minh voucher" onClose={() => onDone()}>
      <form onSubmit={submit}>
        <p>
          Xác nhận đã kiểm tra <strong>{voucher.title}</strong> trên nguồn chính thức.
        </p>
        <ErrorBox error={error} />
        <Field
          label="Bằng chứng (evidence_ref)"
          htmlFor="verify-evidence"
          required
          error={errs.evidence_ref}
          hint="URL ảnh chụp, link nguồn hoặc mã tham chiếu (tối thiểu 3 ký tự)"
        >
          <input
            id="verify-evidence"
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            required
            minLength={3}
            maxLength={1000}
          />
        </Field>
        <Field label="Ghi chú" htmlFor="verify-note" error={errs.note}>
          <textarea id="verify-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={() => onDone()} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || evidence.trim().length < 3}>
            {busy ? 'Đang xác minh…' : 'Xác minh'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RevokeDialog({ voucher, onDone }: { voucher: Voucher; onDone: (v?: Voucher) => void }) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const errs = fieldErrors(error);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await api.revokeVoucher(voucher.id, voucher.version, reason.trim()));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Thu hồi voucher" onClose={() => onDone()}>
      <form onSubmit={submit}>
        <div className="alert alert-error" role="note">
          Thu hồi là <strong>không thể hoàn tác</strong>: voucher <strong>{voucher.title}</strong> sẽ không thể sửa hay
          dùng để đăng nữa.
        </div>
        <ErrorBox error={error} />
        <Field label="Lý do thu hồi" htmlFor="revoke-reason" required error={errs.reason} hint="Tối thiểu 3 ký tự">
          <textarea
            id="revoke-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            minLength={3}
            maxLength={500}
          />
        </Field>
        <div className="field field-check">
          <label>
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Tôi xác nhận
            muốn thu hồi voucher này
          </label>
        </div>
        <div className="form-actions">
          <button type="button" className="btn" onClick={() => onDone()} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-danger" disabled={busy || !confirmed || reason.trim().length < 3}>
            {busy ? 'Đang thu hồi…' : 'Thu hồi'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RevisionTable({ revisions }: { revisions: VoucherRevision[] }) {
  // API returns newest first; compare each snapshot with the one just before it.
  const byRev = new Map(revisions.map((r) => [r.revision, r]));
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">Rev</th>
            <th scope="col">Thời gian</th>
            <th scope="col">Lý do</th>
            <th scope="col">Người tạo</th>
            <th scope="col">Thay đổi so với bản trước</th>
          </tr>
        </thead>
        <tbody>
          {revisions.map((r) => {
            const prev = byRev.get(r.revision - 1) ?? null;
            const diff = snapshotDiff(prev?.snapshot_json ?? null, r.snapshot_json);
            return (
              <tr key={r.revision}>
                <td>{r.revision}</td>
                <td>{formatVN(r.created_at, true)}</td>
                <td>{r.reason}</td>
                <td>{r.created_by ? `#${r.created_by}` : 'hệ thống'}</td>
                <td>
                  {!prev ? (
                    <span className="muted">{r.revision === 1 ? 'Bản đầu tiên' : 'Không có bản trước để so sánh'}</span>
                  ) : diff.length === 0 ? (
                    <span className="muted">Không có khác biệt</span>
                  ) : (
                    <ul className="diff-list">
                      {diff.map((d) => (
                        <li key={d.field}>
                          <strong>{FIELD_LABELS[d.field] ?? d.field}:</strong>{' '}
                          <del>{snapValue(d.field, d.from)}</del> → <ins>{snapValue(d.field, d.to)}</ins>
                        </li>
                      ))}
                    </ul>
                  )}
                  <details className="snapshot">
                    <summary>Snapshot</summary>
                    <pre>{JSON.stringify(r.snapshot_json, null, 2)}</pre>
                  </details>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function VoucherDetailPage() {
  const { id } = useParams();
  const voucherId = Number(id);
  const { user } = useAuth();
  const voucher = useAsync(() => api.voucher(voucherId), [voucherId]);
  const revisions = useAsync(() => api.voucherRevisions(voucherId), [voucherId]);
  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allBrands()]), []);
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<'verify' | 'revoke' | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  if (!Number.isInteger(voucherId) || voucherId <= 0) return <ErrorBox error={new Error('Mã voucher không hợp lệ')} />;

  const v = voucher.data;
  const [websites, brands] = refs.data ?? [[], []];
  const site = v ? websites.find((w) => w.id === v.website_id) : undefined;
  const brand = v ? brands.find((b) => b.id === v.brand_id) : undefined;
  const canEdit = hasRole(user, 'editor');
  const canVerify = hasRole(user, 'editor', 'reviewer');
  const closed = v?.status === 'revoked' || v?.status === 'expired';

  const afterChange = (updated: Voucher | undefined, msg: string) => {
    setDialog(null);
    if (updated) {
      voucher.setData(updated);
      revisions.reload();
      setFlash(msg);
    }
  };

  return (
    <>
      <PageHeader
        title={v ? v.title : 'Voucher'}
        actions={
          v &&
          !editing && (
            <>
              {canEdit && v.status !== 'revoked' && (
                <button type="button" className="btn" onClick={() => setEditing(true)}>
                  Sửa
                </button>
              )}
              {canVerify && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={closed}
                  title={closed ? 'Không thể xác minh voucher đã hết hạn/thu hồi' : undefined}
                  onClick={() => setDialog('verify')}
                >
                  {v.status === 'verified' ? 'Xác minh lại' : 'Xác minh'}
                </button>
              )}
              {canVerify && v.status !== 'revoked' && (
                <button type="button" className="btn btn-danger" onClick={() => setDialog('revoke')}>
                  Thu hồi
                </button>
              )}
            </>
          )
        }
      >
        <p>
          <Link to="/vouchers">‹ Danh sách voucher</Link>
        </p>
      </PageHeader>
      {flash && (
        <div className="alert alert-success" role="status">
          {flash}
        </div>
      )}
      {voucher.loading && !v && <Loading />}
      <ErrorBox error={voucher.error} onRetry={voucher.reload} />
      {v && editing && (
        <>
          {refs.loading && <Loading />}
          <ErrorBox error={refs.error} onRetry={refs.reload} />
          {refs.data && (
            <VoucherForm
              voucher={v}
              websites={websites}
              brands={brands}
              submitLabel="Lưu thay đổi"
              onCancel={() => setEditing(false)}
              onSubmit={async (initial, f) => {
                const body = buildPatch(initial, f, v.version);
                if (Object.keys(body).length === 1) {
                  setEditing(false);
                  return;
                }
                const updated = await api.patchVoucher(v.id, body);
                setEditing(false);
                afterChange(updated, 'Đã lưu thay đổi.');
              }}
            />
          )}
        </>
      )}
      {v && !editing && (
        <div className="detail-grid">
          <section className="card">
            <h2>Thông tin</h2>
            <dl className="dl">
              <dt>Trạng thái</dt>
              <dd>
                <StatusBadge status={v.status} /> {v.stale && <Badge tone="badge-amber">stale</Badge>}{' '}
                {v.is_demo && <Badge tone="badge-amber">demo</Badge>}
              </dd>
              <dt>Website</dt>
              <dd>{site?.domain ?? `#${v.website_id}`}</dd>
              <dt>Brand</dt>
              <dd>{brand ? `${brand.name} (${brand.slug})` : `#${v.brand_id}`}</dd>
              <dt>Mã ngoài</dt>
              <dd>{v.external_id ?? '—'}</dd>
              <dt>Offer key</dt>
              <dd className="mono small">{v.offer_key}</dd>
              <dt>URL nguồn</dt>
              <dd className="break">
                <ExtLink href={v.source_url} />
              </dd>
              <dt>URL landing</dt>
              <dd className="break">
                <ExtLink href={v.landing_url} />
              </dd>
              <dt>URL affiliate</dt>
              <dd className="break">
                <ExtLink href={v.affiliate_url} />
              </dd>
              <dt>Bắt đầu</dt>
              <dd>{formatVN(v.starts_at)}</dd>
              <dt>Hết hạn</dt>
              <dd>{formatVN(v.expires_at)}</dd>
              <dt>Hoa hồng</dt>
              <dd>{formatMoney(v.commission_amount, v.currency)}</dd>
              <dt>Điều kiện</dt>
              <dd className="pre-line">{v.conditions || '—'}</dd>
              <dt>Mô tả</dt>
              <dd className="pre-line">{v.description || '—'}</dd>
            </dl>
          </section>
          <section className="card">
            <h2>Điều kiện đăng</h2>
            <EligibilityList reasons={v.eligibility} />
            <h2>Xác minh & nguồn</h2>
            <dl className="dl">
              <dt>Xác minh lúc</dt>
              <dd>{formatVN(v.verified_at)}</dd>
              <dt>Người xác minh</dt>
              <dd>{v.verified_by ? `#${v.verified_by}` : '—'}</dd>
              <dt>Bằng chứng</dt>
              <dd className="break">{v.evidence_ref ? <ExtLink href={v.evidence_ref}>{v.evidence_ref}</ExtLink> : '—'}</dd>
              <dt>Nguồn kiểm tra lúc</dt>
              <dd>{formatVN(v.source_checked_at)}</dd>
              {v.revoked_reason && (
                <>
                  <dt>Lý do thu hồi</dt>
                  <dd>{v.revoked_reason}</dd>
                </>
              )}
              <dt>Nguồn gốc</dt>
              <dd>{v.origin}</dd>
              <dt>Nhà cung cấp nguồn</dt>
              <dd>{v.source_provider ?? '—'}</dd>
              <dt>Revision</dt>
              <dd>{v.current_revision}</dd>
              <dt>Version</dt>
              <dd>{v.version}</dd>
              <dt>Tạo lúc</dt>
              <dd>{formatVN(v.created_at)}</dd>
              <dt>Cập nhật</dt>
              <dd>{formatVN(v.updated_at)}</dd>
            </dl>
          </section>
        </div>
      )}
      {v && (
        <section className="card" aria-labelledby="rev-title">
          <h2 id="rev-title">Lịch sử revision</h2>
          {revisions.loading && !revisions.data && <Loading />}
          <ErrorBox error={revisions.error} onRetry={revisions.reload} />
          {revisions.data && revisions.data.length === 0 && <Empty>Chưa có revision.</Empty>}
          {revisions.data && revisions.data.length > 0 && <RevisionTable revisions={revisions.data} />}
        </section>
      )}
      {v && dialog === 'verify' && <VerifyDialog voucher={v} onDone={(u) => afterChange(u, 'Đã xác minh voucher.')} />}
      {v && dialog === 'revoke' && <RevokeDialog voucher={v} onDone={(u) => afterChange(u, 'Đã thu hồi voucher.')} />}
    </>
  );
}
