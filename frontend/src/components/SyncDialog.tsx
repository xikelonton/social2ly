import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { api } from '../api/endpoints';
import type { Job, Website } from '../types/api';
import { ErrorBox, Loading, Modal, StatusBadge } from './ui';
import { JOB_STATUS_LABELS } from '../lib/labels';
import { formatVN } from '../lib/datetime';

const POLL_MS = 1500;
const MAX_POLLS = 400; // ~10 minutes

function issueText(i: unknown): string {
  if (typeof i === 'string') return i;
  if (typeof i === 'object' && i !== null) {
    const r = i as Record<string, unknown>;
    return String(r.message ?? r.code ?? JSON.stringify(r));
  }
  return String(i);
}

/** Starts a sync job for a website (POST /websites/{id}/sync) and polls GET /jobs/{id} until it finishes. */
export function SyncDialog({ website, onClose }: { website: Website; onClose: (changed: boolean) => void }) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let polls = 0;

    const poll = async (id: number) => {
      if (cancelled) return;
      try {
        const j = await api.job(id);
        if (cancelled) return;
        setJob(j);
        if (j.status === 'succeeded' || j.status === 'failed') return;
      } catch (e) {
        if (!cancelled) setError(e);
        return;
      }
      if (++polls >= MAX_POLLS) {
        setTimedOut(true);
        return;
      }
      timer = window.setTimeout(() => void poll(id), POLL_MS);
    };

    (async () => {
      try {
        const j = await api.syncWebsite(website.id);
        if (cancelled) return;
        setJob(j);
        timer = window.setTimeout(() => void poll(j.id), POLL_MS);
      } catch (e) {
        if (cancelled) return;
        // A sync is already running: follow that job instead.
        const existing =
          e instanceof ApiError && e.code === 'sync_in_progress'
            ? Number((e.details as { job_id?: unknown } | null)?.job_id)
            : NaN;
        if (Number.isFinite(existing)) void poll(existing);
        else setError(e);
      }
    })();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [website.id]);

  const done = job?.status === 'succeeded' || job?.status === 'failed';
  const r = job?.result_json ?? null;

  return (
    <Modal title={`Đồng bộ ${website.domain}`} onClose={() => onClose(done)} wide>
      <ErrorBox error={error} />
      {!error && !job && <Loading text="Đang tạo job đồng bộ…" />}
      {job && (
        <div aria-live="polite">
          <p>
            Job #{job.id}: <StatusBadge status={job.status} labels={JOB_STATUS_LABELS} />
            {job.finished_at && <span className="muted"> — xong lúc {formatVN(job.finished_at, true)}</span>}
          </p>
          {!done && !timedOut && <Loading text="Đang đồng bộ, vui lòng chờ…" />}
          {timedOut && (
            <div className="alert alert-warn">Job vẫn chưa xong sau thời gian chờ. Xem lại trạng thái website sau.</div>
          )}
          {job.status === 'failed' && (
            <div className="alert alert-error" role="alert">
              Đồng bộ thất bại: {job.error ?? 'không rõ lỗi'}
            </div>
          )}
          {job.status === 'succeeded' && r && (
            <>
              <dl className="stat-inline">
                {(['fetched', 'created', 'updated', 'unchanged', 'skipped'] as const).map((k) => (
                  <div key={k}>
                    <dt>
                      {{ fetched: 'Đã lấy', created: 'Tạo mới', updated: 'Cập nhật', unchanged: 'Không đổi', skipped: 'Bỏ qua' }[k]}
                    </dt>
                    <dd>{r[k] ?? 0}</dd>
                  </div>
                ))}
              </dl>
              {r.skipped_items && r.skipped_items.length > 0 && (
                <>
                  <h3>Mục bị bỏ qua</h3>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">external_id</th>
                          <th scope="col">Lý do</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.skipped_items.map((s, i) => (
                          <tr key={`${s.external_id ?? ''}-${i}`}>
                            <td>{s.external_id ?? '—'}</td>
                            <td>{s.issues.map(issueText).join(', ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => onClose(done)}>
          Đóng
        </button>
      </div>
    </Modal>
  );
}
