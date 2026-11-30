/** M3 publishing ops on a post: attempts table, retry confirmation, UNKNOWN reconciliation dialog. */
import { useState, type FormEvent } from 'react';
import { fieldErrors } from '../api/client';
import { api } from '../api/endpoints';
import { formatVN } from '../lib/datetime';
import { permalinkHint } from '../lib/format';
import { ATTEMPT_OUTCOME_LABELS, label, RECONCILE_OUTCOME_LABELS } from '../lib/labels';
import type { Post, PublishAttempt, ReconcileOutcome } from '../types/api';
import { Badge, ConfirmDialog, ErrorBox, Field, Modal } from './ui';

const ATTEMPT_TONE: Record<string, string> = {
  published: 'badge-green',
  rate_limited: 'badge-amber',
  transient: 'badge-amber',
  auth_error: 'badge-red',
  permanent: 'badge-red',
  unknown: 'badge-amber',
};

export function AttemptsTable({ attempts }: { attempts: PublishAttempt[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">Lần</th>
            <th scope="col">Provider</th>
            <th scope="col">Kết quả</th>
            <th scope="col">Mã provider</th>
            <th scope="col">Lỗi</th>
            <th scope="col">ID bài ngoài</th>
            <th scope="col">Bắt đầu</th>
            <th scope="col">Kết thúc</th>
          </tr>
        </thead>
        <tbody>
          {attempts.map((a) => (
            <tr key={a.attempt_no}>
              <td>{a.attempt_no}</td>
              <td>{a.provider}</td>
              <td>
                <Badge tone={ATTEMPT_TONE[a.outcome] ?? 'badge-gray'} title={a.outcome}>
                  {label(ATTEMPT_OUTCOME_LABELS, a.outcome)}
                </Badge>
                {a.retry_after_seconds !== null && <div className="muted small">Retry-After {a.retry_after_seconds}s</div>}
              </td>
              <td className="mono small">{a.provider_code ?? '—'}</td>
              <td className="small">{a.sanitized_error ?? '—'}</td>
              <td className="mono small break">{a.external_id ?? '—'}</td>
              <td className="nowrap">{formatVN(a.started_at, true)}</td>
              <td className="nowrap">{formatVN(a.ended_at, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Confirmation for POST /posts/{id}/retry (FAILED only). Server errors (e.g. 409 unsafe_retry) stay in the dialog. */
export function RetryDialog({ post, onDone, onClose }: { post: Post; onDone: (p: Post) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await api.retryPost(post.id, post.version));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      title={`Thử lại bài #${post.id}`}
      message={
        <>
          <p>
            Bài sẽ được đưa lại vào hàng đợi và đăng <strong>ngay</strong> (sau khi kiểm tra lại điều kiện). Máy chủ chỉ cho thử
            lại khi lần trước <strong>chắc chắn chưa đăng</strong>.
          </p>
          {post.last_error && <p className="muted small">Lỗi gần nhất: {post.last_error}</p>}
        </>
      }
      confirmLabel="Thử lại"
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    />
  );
}

function isHttpUrl(u: string): boolean {
  return /^https?:\/\/\S+$/i.test(u);
}

export interface ReconcileErrors {
  external_id?: string;
  permalink?: string;
  note?: string;
}

/** Client-side mirror of ReconcileIn + publisher.reconcile() rules. */
export function validateReconcile(outcome: ReconcileOutcome, externalId: string, permalink: string, note: string): ReconcileErrors {
  const errs: ReconcileErrors = {};
  if (note.trim().length < 3) errs.note = 'Ghi chú bắt buộc (tối thiểu 3 ký tự): bạn đã kiểm tra ở đâu, thấy gì.';
  if (outcome === 'published') {
    if (!externalId.trim() && !permalink.trim()) {
      errs.permalink = 'Cần permalink hoặc ID bài ngoài làm bằng chứng đã đăng.';
    } else if (permalink.trim() && !isHttpUrl(permalink.trim())) {
      errs.permalink = 'Permalink phải là URL http(s).';
    }
  }
  return errs;
}

export function ReconcileDialog({
  post,
  channel,
  externalId,
  onDone,
  onClose,
}: {
  post: Post;
  channel?: string | null;
  externalId?: string | null;
  onDone: (p: Post) => void;
  onClose: () => void;
}) {
  const [outcome, setOutcome] = useState<ReconcileOutcome>('published');
  const [extId, setExtId] = useState('');
  const [permalink, setPermalink] = useState('');
  const [note, setNote] = useState('');
  const [local, setLocal] = useState<ReconcileErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const server = fieldErrors(error);
  const hint = permalinkHint(channel, externalId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validateReconcile(outcome, extId, permalink, note);
    setLocal(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    const published = outcome === 'published';
    try {
      onDone(
        await api.reconcilePost(post.id, {
          version: post.version,
          outcome,
          external_id: published ? extId.trim() || null : null,
          permalink: published ? permalink.trim() || null : null,
          note: note.trim(),
        }),
      );
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Modal title={`Đối soát bài #${post.id}`} onClose={onClose} wide>
      <form onSubmit={submit} noValidate aria-label="Đối soát bài UNKNOWN">
        <div className="alert alert-warn" role="note">
          Bài ở trạng thái <strong>Chưa rõ</strong> (timeout/lỗi máy chủ khi gửi): có thể đã đăng hoặc chưa. Hệ thống{' '}
          <strong>không bao giờ tự thử lại</strong> bài UNKNOWN để tránh đăng trùng. Hãy mở kênh kiểm tra, rồi ghi nhận kết quả
          ở đây. Chọn “Chưa đăng” sẽ chuyển bài sang Thất bại — sau đó mới có thể bấm Thử lại.
        </div>
        <ErrorBox error={error} />
        <fieldset className="role-set">
          <legend>Kết quả kiểm tra trên kênh</legend>
          {(['published', 'not_published'] as const).map((o) => (
            <label key={o}>
              <input type="radio" name="rc-outcome" value={o} checked={outcome === o} onChange={() => setOutcome(o)} />
              {RECONCILE_OUTCOME_LABELS[o]}
            </label>
          ))}
        </fieldset>
        {outcome === 'published' && (
          <div className="form-grid">
            <Field label="Permalink" htmlFor="rc-permalink" error={local.permalink ?? server.permalink} hint={`Dạng ${hint}`}>
              <input
                id="rc-permalink"
                type="url"
                inputMode="url"
                value={permalink}
                onChange={(e) => setPermalink(e.target.value)}
                placeholder={hint}
                maxLength={1000}
              />
            </Field>
            <Field label="ID bài ngoài (external_id)" htmlFor="rc-extid" error={local.external_id ?? server.external_id} hint="Cần permalink hoặc ID">
              <input id="rc-extid" value={extId} onChange={(e) => setExtId(e.target.value)} maxLength={255} />
            </Field>
          </div>
        )}
        <Field label="Ghi chú đối soát" htmlFor="rc-note" required error={local.note ?? server.note} hint="Tối thiểu 3 ký tự">
          <textarea id="rc-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} required />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang lưu…' : 'Ghi nhận đối soát'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
