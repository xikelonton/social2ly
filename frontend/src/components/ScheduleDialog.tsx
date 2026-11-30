import { useState, type FormEvent } from 'react';
import { api } from '../api/endpoints';
import { isoToLocalInput, localInputToIso } from '../lib/datetime';
import type { Post } from '../types/api';
import { ErrorBox, Field, Modal } from './ui';

/** Schedule / re-schedule a post (Vietnam time). The server re-runs the guard and may answer 409 guard_failed. */
export function ScheduleDialog({
  post,
  title = 'Lên lịch đăng',
  destinationName,
  onDone,
  onClose,
}: {
  post: Pick<Post, 'id' | 'version' | 'scheduled_at'>;
  title?: string;
  destinationName?: string;
  onDone: (p: Post) => void;
  onClose: () => void;
}) {
  const [when, setWhen] = useState(() => isoToLocalInput(post.scheduled_at));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await api.schedulePost(post.id, post.version, localInputToIso(when)));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit}>
        <p>
          Bài #{post.id}
          {destinationName && <> · {destinationName}</>}
        </p>
        <ErrorBox error={error} />
        <Field
          label="Thời gian đăng (giờ Việt Nam)"
          htmlFor="schedule-at"
          required
          hint="Hệ thống kiểm tra lại giới hạn nhóm, chống trùng, hạn voucher và thời gian chiến dịch"
        >
          <input id="schedule-at" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !when}>
            {busy ? 'Đang lưu…' : 'Lưu lịch'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
