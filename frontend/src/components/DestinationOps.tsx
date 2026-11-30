/** M3 destination ops: API token (Page/Telegram), credential check, pause/resume. */
import { useState, type FormEvent } from 'react';
import { ApiError, fieldErrors } from '../api/client';
import { api } from '../api/endpoints';
import { formatVN, localInputToIso } from '../lib/datetime';
import type { CredentialCheck, Destination } from '../types/api';
import { ReasonDialog } from './content';
import { Badge, ConfirmDialog, ErrorBox, Field } from './ui';

/**
 * Token management. The token is write-only: it is never returned by the API and never rendered back; the input is
 * cleared after a successful save. Server-side: admin only; Facebook groups are manual-only (no token).
 */
export function CredentialSection({
  destination: d,
  canManage,
  onChanged,
}: {
  destination: Destination;
  canManage: boolean;
  onChanged: (d: Destination, msg: string) => void;
}) {
  const [token, setToken] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState<'save' | 'check' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<unknown>(null);
  const [check, setCheck] = useState<CredentialCheck | null>(null);
  const [checkError, setCheckError] = useState<unknown>(null);
  const errs = fieldErrors(error);

  if (d.channel === 'facebook_group') {
    return (
      <section className="card" aria-labelledby="cred-title">
        <h2 id="cred-title">Token API</h2>
        <p className="muted">Nhóm Facebook chỉ đăng thủ công qua Group Assistant — không lưu token, hệ thống không tự đăng vào nhóm.</p>
      </section>
    );
  }

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setCheck(null);
    let expiresAt: string | null;
    try {
      expiresAt = localInputToIso(expires);
    } catch (err) {
      setError(err);
      return;
    }
    setBusy('save');
    try {
      const nd = await api.setCredential(d.id, { version: d.version, token: token.trim(), expires_at: expiresAt });
      setToken('');
      setExpires('');
      onChanged(nd, 'Đã lưu token (mã hóa phía máy chủ).');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const runCheck = async () => {
    setBusy('check');
    setCheck(null);
    setCheckError(null);
    try {
      setCheck(await api.checkCredential(d.id));
    } catch (err) {
      setCheckError(err);
    } finally {
      setBusy(null);
    }
  };

  const doDelete = async () => {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const nd = await api.deleteCredential(d.id);
      setConfirmDelete(false);
      setCheck(null);
      onChanged(nd, 'Đã xóa token.');
    } catch (err) {
      setDeleteError(err);
    } finally {
      setDeleteBusy(false);
    }
  };

  const providerOff = checkError instanceof ApiError && checkError.code === 'provider_unavailable';

  return (
    <section className="card" aria-labelledby="cred-title">
      <h2 id="cred-title">Token API</h2>
      <dl className="dl">
        <dt>Trạng thái</dt>
        <dd>{d.has_credential ? <Badge tone="badge-green">Đã có token</Badge> : <Badge tone="badge-amber">Chưa có token</Badge>}</dd>
        {d.has_credential && (
          <>
            <dt>Lưu lúc</dt>
            <dd>{formatVN(d.credential_set_at)}</dd>
            <dt>Hết hạn</dt>
            <dd>{d.credential_expires_at ? formatVN(d.credential_expires_at) : 'Không đặt'}</dd>
          </>
        )}
      </dl>
      <p className="muted small">Token chỉ ghi, không bao giờ hiển thị lại. Lưu token mới sẽ thay token cũ.</p>
      {canManage ? (
        <>
          <form onSubmit={save} aria-label="Lưu token" autoComplete="off">
            <ErrorBox error={error} />
            <div className="form-grid">
              <Field
                label={d.has_credential ? 'Token mới' : 'Token'}
                htmlFor="cred-token"
                required
                error={errs.token}
                hint={d.channel === 'telegram_channel' ? 'Bot token Telegram (bot phải là admin của kênh)' : 'Page access token'}
              >
                <input
                  id="cred-token"
                  type="password"
                  autoComplete="new-password"
                  spellCheck={false}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  minLength={10}
                  maxLength={4000}
                  required
                />
              </Field>
              <Field label="Hết hạn (giờ VN, không bắt buộc)" htmlFor="cred-expires" error={errs.expires_at} hint="Nhận cảnh báo khi token sắp hết hạn">
                <input id="cred-expires" type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
              </Field>
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={busy !== null || token.trim().length < 10}>
                {busy === 'save' ? 'Đang lưu…' : 'Lưu token'}
              </button>
            </div>
          </form>
          <div className="page-actions">
            <button type="button" className="btn" onClick={() => void runCheck()} disabled={busy !== null || !d.has_credential}>
              {busy === 'check' ? 'Đang kiểm tra…' : 'Kiểm tra token'}
            </button>
            {d.has_credential && (
              <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)} disabled={busy !== null}>
                Xóa token
              </button>
            )}
          </div>
          <div aria-live="polite">
            {check && (
              <div className={check.ok ? 'alert alert-success' : 'alert alert-error'} role="status">
                {check.ok ? 'Token hợp lệ.' : 'Token không hợp lệ.'}
                {check.provider_code && <> Mã provider: <code>{check.provider_code}</code>.</>}
                {check.error && <div className="small">{check.error}</div>}
              </div>
            )}
            {checkError !== null && (
              <ErrorBox
                error={checkError}
                title={providerOff ? 'Không kiểm tra được: PUBLISH_MODE=off' : 'Không kiểm tra được token'}
              />
            )}
          </div>
        </>
      ) : (
        <p className="muted small">Chỉ quản trị viên được lưu/xóa/kiểm tra token.</p>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title="Xóa token"
          message={
            <>
              Xóa token của <strong>{d.name}</strong>? Các bài đã lên lịch của kênh sẽ không đăng tự động được cho tới khi lưu
              token mới.
            </>
          }
          confirmLabel="Xóa token"
          danger
          busy={deleteBusy}
          error={deleteError}
          onConfirm={() => void doDelete()}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </section>
  );
}

/** Pause (reason required) / resume a destination. `paused_reason` is shown prominently (auto-pause on auth error). */
export function PauseControls({
  destination: d,
  canManage,
  onChanged,
}: {
  destination: Destination;
  canManage: boolean;
  onChanged: (d: Destination, msg: string) => void;
}) {
  const [dialog, setDialog] = useState<'pause' | 'resume' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const autoPaused = !!d.paused_reason && d.paused_reason.startsWith('auth_error');

  const resume = async () => {
    setBusy(true);
    setError(null);
    try {
      const nd = await api.resumeDestination(d.id, d.version);
      setDialog(null);
      onChanged(nd, 'Đã tiếp tục kênh.');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {d.paused_reason ? (
        <div className="alert alert-error paused-callout" role="alert">
          <strong>Kênh đang tạm dừng</strong> — không bài nào được đăng.
          <div>Lý do: {d.paused_reason}</div>
          {autoPaused && (
            <div className="hint">
              Hệ thống tự tạm dừng vì lỗi token/quyền. Cập nhật token (và bấm “Kiểm tra token”) rồi bấm “Tiếp tục”.
            </div>
          )}
          {canManage && (
            <div className="alert-footer">
              <button type="button" className="btn btn-small btn-primary" onClick={() => setDialog('resume')}>
                Tiếp tục
              </button>
            </div>
          )}
        </div>
      ) : (
        canManage && (
          <button type="button" className="btn" onClick={() => setDialog('pause')}>
            Tạm dừng kênh
          </button>
        )
      )}
      {dialog === 'pause' && (
        <ReasonDialog
          title={`Tạm dừng: ${d.name}`}
          message="Kênh sẽ không đăng bài nào (kể cả bài đã lên lịch) cho tới khi bấm Tiếp tục. Bài không bị hủy."
          confirmLabel="Tạm dừng"
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => {
            const nd = await api.pauseDestination(d.id, d.version, reason);
            setDialog(null);
            onChanged(nd, 'Đã tạm dừng kênh.');
          }}
        />
      )}
      {dialog === 'resume' && (
        <ConfirmDialog
          title={`Tiếp tục: ${d.name}`}
          message={
            autoPaused
              ? 'Kênh bị tạm dừng do lỗi token. Chỉ tiếp tục khi đã lưu token mới hợp lệ, nếu không bài sẽ lại lỗi.'
              : 'Kênh sẽ đăng lại các bài đã lên lịch đủ điều kiện.'
          }
          confirmLabel="Tiếp tục"
          busy={busy}
          error={error}
          onConfirm={() => void resume()}
          onCancel={() => setDialog(null)}
        />
      )}
    </>
  );
}
