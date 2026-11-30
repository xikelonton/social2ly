import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { Badge, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Pagination, StatusBadge } from '../components/ui';
import { AFFILIATE_CSV_COLUMNS, AFFILIATE_CSV_REQUIRED, affiliateCsvTemplate, downloadText } from '../lib/csv';
import { addDays, daysBetween, formatVN, vnDateRangeToIso, vnToday } from '../lib/datetime';
import { formatMoney } from '../lib/format';
import {
  FIELD_LABELS,
  JOB_STATUS_LABELS,
  label,
  ORDER_SOURCE_LABELS,
  ORDER_STATUS_LABELS,
  ORDER_UPSERT_LABELS,
} from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import {
  ORDER_STATUSES,
  type AffiliateImportCommit,
  type AffiliateImportPreview,
  type AffiliateOrder,
  type Job,
} from '../types/api';

const PAGE_SIZE = 25;
const MAX_IMPORT_BYTES = 5_000_000;
const MAX_SYNC_DAYS = 31;
const POLL_MS = 1500;
const MAX_POLLS = 400;

const ORDER_TONE: Record<string, string> = {
  pending: 'badge-amber',
  approved: 'badge-green',
  rejected: 'badge-red',
  reversed: 'badge-dark',
};

export function OrderStatusBadge({ status }: { status: string | null }) {
  if (!status) return <span className="muted">—</span>;
  return <Badge tone={ORDER_TONE[status] ?? 'badge-gray'}>{label(ORDER_STATUS_LABELS, status)}</Badge>;
}

/* ------------------------------------------------------------------ events drawer */

function OrderEventsDrawer({ order, onClose }: { order: AffiliateOrder; onClose: () => void }) {
  const events = useAsync(() => api.affiliateOrderEvents(order.id), [order.id]);
  return (
    <Modal title={`Đơn ${order.external_order_id}`} onClose={onClose} drawer>
      <dl className="dl">
        <dt>Provider</dt>
        <dd>{order.provider}</dd>
        <dt>Trạng thái</dt>
        <dd>
          <OrderStatusBadge status={order.status} />
        </dd>
        <dt>Hoa hồng</dt>
        <dd>{formatMoney(order.commission, order.currency)}</dd>
        <dt>Thời điểm đơn</dt>
        <dd>{formatVN(order.occurred_at)}</dd>
        <dt>Bài</dt>
        <dd>{order.post_id ? <Link to={`/posts/${order.post_id}`}>#{order.post_id}</Link> : <span className="muted">chưa gán</span>}</dd>
        <dt>subid</dt>
        <dd className="mono small break">{order.subid ?? '—'}</dd>
        <dt>Merchant</dt>
        <dd>{order.merchant ?? '—'}</dd>
      </dl>
      <h3>Lịch sử trạng thái</h3>
      {events.loading && !events.data && <Loading />}
      <ErrorBox error={events.error} onRetry={events.reload} />
      {events.data && events.data.length === 0 && <Empty>Chưa có sự kiện.</Empty>}
      {events.data && events.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Thời gian</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Hoa hồng</th>
                <th scope="col">Nguồn</th>
                <th scope="col">Ghi chú</th>
              </tr>
            </thead>
            <tbody>
              {events.data.map((e, i) => (
                <tr key={`${e.recorded_at}-${i}`}>
                  <td className="nowrap">{formatVN(e.recorded_at, true)}</td>
                  <td className="nowrap">
                    {e.from_status ? <OrderStatusBadge status={e.from_status} /> : <span className="muted">mới</span>} →{' '}
                    <OrderStatusBadge status={e.to_status} />
                  </td>
                  <td className="nowrap">{formatMoney(e.commission, order.currency)}</td>
                  <td>{label(ORDER_SOURCE_LABELS, e.source)}</td>
                  <td>{e.note ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onClose}>
          Đóng
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ CSV import */

function OutcomeCounts({ counts }: { counts: Record<string, unknown> }) {
  const entries = Object.entries(counts).filter(([k, v]) => !k.startsWith('_') && typeof v === 'number');
  if (entries.length === 0) return <p className="muted">Không có thay đổi.</p>;
  return (
    <dl className="stat-inline" aria-label="Kết quả">
      {entries.map(([k, v]) => (
        <div key={k}>
          <dt>{label(ORDER_UPSERT_LABELS, k)}</dt>
          <dd>{v as number}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AffiliateImport({ onImported }: { onImported: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<AffiliateImportPreview | null>(null);
  const [result, setResult] = useState<AffiliateImportCommit | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<'preview' | 'commit' | null>(null);
  const keyRef = useRef<string | null>(null);

  const reset = () => {
    setPreview(null);
    setResult(null);
    setError(null);
    keyRef.current = null;
  };

  const onPreview = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    reset();
    if (file.size > MAX_IMPORT_BYTES) {
      setError(new Error('File CSV vượt quá 5MB'));
      return;
    }
    setBusy('preview');
    try {
      setPreview(await api.affiliateImportPreview(file));
      // One key per successful preview: a retried commit replays instead of importing twice.
      keyRef.current = newIdempotencyKey();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const onCommit = async () => {
    if (!file || !preview || !keyRef.current) return;
    setBusy('commit');
    setError(null);
    try {
      setResult(await api.affiliateImportCommit(file, keyRef.current));
      onImported();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const hasErrors = !!preview && preview.summary.invalid > 0;
  const empty = !!preview && preview.summary.total === 0;

  return (
    <section className="card" aria-labelledby="aff-import">
      <h2 id="aff-import">Nhập đơn từ CSV</h2>
      <p className="small">
        File UTF-8, tối đa 5MB / 5000 dòng. Cột: <code>{AFFILIATE_CSV_COLUMNS.join(', ')}</code>. Bắt buộc:{' '}
        <code>{AFFILIATE_CSV_REQUIRED.join(', ')}</code>. <code>status</code>: pending | approved | rejected | reversed. Thời gian phải có
        múi giờ, ví dụ <code>2026-12-01T10:00:00+07:00</code>. Chỉ import khi không còn dòng lỗi.
      </p>
      <form onSubmit={onPreview} className="filters">
        <Field label="File CSV" htmlFor="aff-file" required>
          <input
            id="aff-file"
            type="file"
            accept=".csv,text/csv"
            aria-required="true"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              reset();
            }}
          />
        </Field>
        <button type="submit" className="btn btn-primary" disabled={!file || busy !== null}>
          {busy === 'preview' ? 'Đang kiểm tra…' : 'Xem trước'}
        </button>
        <button type="button" className="btn" onClick={() => downloadText('affiliate-orders-template.csv', affiliateCsvTemplate())}>
          Tải file mẫu CSV
        </button>
      </form>
      <ErrorBox error={error} title="Không xử lý được file" />
      {result && (
        <div className="alert alert-success" role="status">
          Đã import {result.summary.total} dòng.
          <OutcomeCounts counts={result.outcomes} />
        </div>
      )}
      {preview && !result && (
        <>
          <dl className="stat-inline" aria-label="Tóm tắt">
            <div>
              <dt>Tổng dòng</dt>
              <dd>{preview.summary.total}</dd>
            </div>
            <div className={hasErrors ? 'stat-bad' : undefined}>
              <dt>Lỗi</dt>
              <dd>{preview.summary.invalid}</dd>
            </div>
          </dl>
          {hasErrors && (
            <div className="alert alert-error" role="alert">
              Còn {preview.summary.invalid} dòng lỗi. Sửa file rồi xem trước lại — không thể import khi còn lỗi.
            </div>
          )}
          {preview.rows.length === 0 ? (
            <p className="muted">File không có dòng dữ liệu nào.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Dòng</th>
                    <th scope="col">external_order_id</th>
                    <th scope="col">Kết quả</th>
                    <th scope="col">Lỗi</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={r.line} className={r.errors.length ? 'row-error' : undefined}>
                      <td>{r.line}</td>
                      <td className="mono small">{r.external_order_id || '—'}</td>
                      <td>{r.errors.length ? <Badge tone="badge-red">Lỗi</Badge> : <Badge tone="badge-blue">Hợp lệ</Badge>}</td>
                      <td>
                        {r.errors.length > 0 && (
                          <ul className="row-errors">
                            {r.errors.map((e, i) => (
                              <li key={`${e.field}-${i}`}>
                                <strong>{FIELD_LABELS[e.field] ?? e.field}:</strong> {e.message}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void onCommit()}
              disabled={hasErrors || empty || busy !== null}
              title={hasErrors ? 'Còn dòng lỗi' : empty ? 'Không có dòng để import' : undefined}
            >
              {busy === 'commit' ? 'Đang import…' : 'Import'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ AccessTrade sync */

export function validateSyncRange(since: string, until: string): string | null {
  if (!since || !until) return 'Chọn đủ ngày bắt đầu và kết thúc.';
  const span = daysBetween(since, until);
  if (span < 0) return 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.';
  if (span + 1 > MAX_SYNC_DAYS) return `Tối đa ${MAX_SYNC_DAYS} ngày mỗi lần đồng bộ.`;
  return null;
}

function useJobPolling(jobId: number | null) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (jobId === null) return;
    let cancelled = false;
    let timer: number | undefined;
    let polls = 0;
    setJob(null);
    setError(null);
    setTimedOut(false);
    const poll = async () => {
      try {
        const j = await api.job(jobId);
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
      timer = window.setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [jobId]);
  return { job, error, timedOut };
}

export function AccessTradeSync({ onSynced }: { onSynced: () => void }) {
  const today = vnToday();
  const [since, setSince] = useState(addDays(today, -6));
  const [until, setUntil] = useState(today);
  const [localError, setLocalError] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  const { job, error: pollError, timedOut } = useJobPolling(jobId);
  const done = job?.status === 'succeeded' || job?.status === 'failed';
  const onSyncedRef = useRef(onSynced);
  onSyncedRef.current = onSynced;

  useEffect(() => {
    if (job?.status === 'succeeded') onSyncedRef.current();
  }, [job?.status]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const err = validateSyncRange(since, until);
    setLocalError(err);
    if (err) return;
    const range = vnDateRangeToIso(since, until);
    setBusy(true);
    setError(null);
    setJobId(null);
    try {
      const res = await api.affiliateSyncAccesstrade(range.start, range.end);
      setJobId(res.job_id);
    } catch (e2) {
      setError(e2);
    } finally {
      setBusy(false);
    }
  };

  const running = busy || (jobId !== null && !done && !timedOut && !pollError);

  return (
    <section className="card" aria-labelledby="aff-sync">
      <h2 id="aff-sync">Đồng bộ AccessTrade</h2>
      <p className="muted small">Lấy đơn từ API AccessTrade theo ngày (giờ VN), tối đa {MAX_SYNC_DAYS} ngày mỗi lần. Chạy nền; có thể rời trang.</p>
      <form onSubmit={submit} className="filters" aria-label="Đồng bộ AccessTrade">
        <Field label="Từ ngày" htmlFor="sync-since" required error={localError ?? undefined}>
          <input id="sync-since" type="date" value={since} onChange={(e) => setSince(e.target.value)} required />
        </Field>
        <Field label="Đến ngày" htmlFor="sync-until" required>
          <input id="sync-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} required />
        </Field>
        <button type="submit" className="btn btn-primary" disabled={running}>
          {running ? 'Đang đồng bộ…' : 'Đồng bộ AccessTrade'}
        </button>
      </form>
      <ErrorBox error={error ?? pollError} />
      {jobId !== null && (
        <div aria-live="polite">
          <p>
            Job #{jobId}: {job ? <StatusBadge status={job.status} labels={JOB_STATUS_LABELS} /> : <span className="muted">đang chờ…</span>}
            {job?.finished_at && <span className="muted"> — xong lúc {formatVN(job.finished_at, true)}</span>}
          </p>
          {!done && !timedOut && !pollError && <Loading text="Đang đồng bộ, vui lòng chờ…" />}
          {timedOut && <div className="alert alert-warn">Job vẫn chưa xong sau thời gian chờ. Kiểm tra lại sau.</div>}
          {job?.status === 'failed' && (
            <div className="alert alert-error" role="alert">
              Đồng bộ thất bại: {job.error ?? 'không rõ lỗi'}
            </div>
          )}
          {job?.status === 'succeeded' && job.result_json && <OutcomeCounts counts={job.result_json as Record<string, unknown>} />}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ page */

export function AffiliatePage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const provider = params.get('provider') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const [providerDraft, setProviderDraft] = useState(provider);
  const list = useAsync(() => api.affiliateOrders({ status, provider, page, page_size: PAGE_SIZE }), [status, provider, page]);
  const [selected, setSelected] = useState<AffiliateOrder | null>(null);
  const isAnalyst = hasRole(user, 'analyst');

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next);
  };

  const data = list.data;
  return (
    <>
      <PageHeader title="Affiliate — đơn hàng">
        <p className="muted">Nguồn sự thật cho doanh thu: chỉ đơn approved được tính hoa hồng. Trạng thái không bao giờ lùi (approved → pending bị bỏ qua).</p>
      </PageHeader>

      {isAnalyst && (
        <div className="two-col">
          <AffiliateImport onImported={list.reload} />
          <AccessTradeSync onSynced={list.reload} />
        </div>
      )}

      <section className="card" aria-labelledby="aff-orders">
        <h2 id="aff-orders">Đơn hàng</h2>
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            update({ provider: providerDraft.trim().toLowerCase() });
          }}
        >
          <div className="field">
            <label htmlFor="of-status">Trạng thái</label>
            <select id="of-status" value={status} onChange={(e) => update({ status: e.target.value })}>
              <option value="">Tất cả</option>
              {ORDER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {label(ORDER_STATUS_LABELS, s)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="of-provider">Provider</label>
            <input id="of-provider" value={providerDraft} onChange={(e) => setProviderDraft(e.target.value)} placeholder="accesstrade" maxLength={32} />
          </div>
          <button type="submit" className="btn">
            Lọc
          </button>
        </form>
        {list.loading && !data && <Loading />}
        <ErrorBox error={list.error} onRetry={list.reload} />
        {data && data.items.length === 0 && <Empty>Chưa có đơn nào phù hợp.</Empty>}
        {data && data.items.length > 0 && (
          <>
            <div className={list.loading ? 'table-wrap is-loading' : 'table-wrap'} aria-busy={list.loading}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Thời điểm</th>
                    <th scope="col">Provider / mã đơn</th>
                    <th scope="col">Trạng thái</th>
                    <th scope="col" className="num">
                      Hoa hồng
                    </th>
                    <th scope="col">Bài</th>
                    <th scope="col">Nguồn</th>
                    <th scope="col">Lịch sử</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((o) => (
                    <tr key={o.id}>
                      <td className="nowrap">{formatVN(o.occurred_at)}</td>
                      <td>
                        {o.provider}
                        <div className="mono small">{o.external_order_id}</div>
                        {o.merchant && <div className="muted small">{o.merchant}</div>}
                      </td>
                      <td>
                        <OrderStatusBadge status={o.status} />
                      </td>
                      <td className="num">{formatMoney(o.commission, o.currency)}</td>
                      <td>{o.post_id ? <Link to={`/posts/${o.post_id}`}>#{o.post_id}</Link> : <span className="muted small">chưa gán</span>}</td>
                      <td>{label(ORDER_SOURCE_LABELS, o.source)}</td>
                      <td>
                        <button type="button" className="btn btn-small" onClick={() => setSelected(o)}>
                          Xem
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => update({ page: String(p) })} />
          </>
        )}
      </section>
      {selected && <OrderEventsDrawer order={selected} onClose={() => setSelected(null)} />}
    </>
  );
}
