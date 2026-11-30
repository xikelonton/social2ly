import { useState, type FormEvent } from 'react';
import { api } from '../api/endpoints';
import { useSystemStatus } from '../components/SystemStatus';
import { ConfirmDialog, ErrorBox, Field, Loading, PageHeader } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { useAsync } from '../lib/useAsync';

export function SettingsPage() {
  const status = useSystemStatus();
  const gs = useAsync(() => api.globalStop(), []);
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const current = gs.data;
  const nextPaused = current ? !current.paused : true;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFlash(null);
    if (reason.trim().length < 3) {
      setError(new Error('Lý do tối thiểu 3 ký tự'));
      return;
    }
    setError(null);
    setConfirming(true);
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.setGlobalStop(nextPaused, reason.trim());
      gs.setData(res);
      status.setGlobalStop(res);
      setReason('');
      setFlash(res.paused ? 'Đã BẬT dừng khẩn cấp toàn hệ thống.' : 'Đã TẮT dừng khẩn cấp.');
      setConfirming(false);
    } catch (e) {
      setError(e);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Cài đặt" />
      <section className="card" aria-labelledby="gs-title">
        <h2 id="gs-title">Dừng khẩn cấp toàn hệ thống (global stop)</h2>
        <p className="small">
          Khi bật, mọi voucher đều không đủ điều kiện đăng và không có bài nào được đăng/lên lịch. Mọi thay đổi được ghi
          audit kèm lý do.
        </p>
        {gs.loading && !current && <Loading />}
        <ErrorBox error={gs.error} onRetry={gs.reload} />
        {current && (
          <>
            <div className={current.paused ? 'alert alert-error' : 'alert alert-success'} role="status">
              Trạng thái hiện tại: <strong>{current.paused ? 'ĐANG DỪNG' : 'Hoạt động bình thường'}</strong>
              {current.reason && <> — lý do: {current.reason}</>}
              {current.updated_at && (
                <>
                  {' '}
                  (cập nhật {formatVN(current.updated_at)}
                  {current.updated_by ? ` bởi #${current.updated_by}` : ''})
                </>
              )}
            </div>
            {flash && (
              <div className="alert alert-success" role="status">
                {flash}
              </div>
            )}
            <form onSubmit={onSubmit}>
              <ErrorBox error={error} />
              <Field label="Lý do (bắt buộc)" htmlFor="gs-reason" required hint="Tối thiểu 3 ký tự, tối đa 500">
                <textarea id="gs-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={500} />
              </Field>
              <div className="form-actions">
                <button type="submit" className={nextPaused ? 'btn btn-danger' : 'btn btn-primary'} disabled={busy}>
                  {nextPaused ? 'Bật dừng khẩn cấp' : 'Tắt dừng khẩn cấp'}
                </button>
              </div>
            </form>
          </>
        )}
      </section>
      {confirming && (
        <ConfirmDialog
          title={nextPaused ? 'Bật dừng khẩn cấp?' : 'Tắt dừng khẩn cấp?'}
          danger={nextPaused}
          busy={busy}
          confirmLabel={nextPaused ? 'Bật dừng khẩn cấp' : 'Tắt dừng khẩn cấp'}
          message={
            <>
              <p>
                {nextPaused
                  ? 'Toàn bộ hệ thống sẽ ngừng đăng bài và mọi voucher sẽ không đủ điều kiện cho tới khi tắt.'
                  : 'Hệ thống sẽ hoạt động trở lại; các voucher đủ điều kiện có thể được dùng.'}
              </p>
              <p>
                Lý do: <em>{reason.trim()}</em>
              </p>
            </>
          }
          onConfirm={() => void apply()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}
