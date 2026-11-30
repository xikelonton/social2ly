import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Query } from '../api/client';
import { api } from '../api/endpoints';
import { Empty, ErrorBox, Field, Loading, PageHeader } from '../components/ui';
import { downloadBlob } from '../lib/csv';
import { addDays, daysBetween, vnDateLabel, vnDateRangeToIso, vnToday } from '../lib/datetime';
import { formatCount, formatPercent, formatVnd, NA } from '../lib/format';
import { CHANNEL_LABELS, label } from '../lib/labels';
import { useAsync } from '../lib/useAsync';
import { CHANNELS, type AnalyticsSummary, type BreakdownBy, type BreakdownRow, type ExportKind, type Recommendations } from '../types/api';

const MAX_RANGE_DAYS = 400;

interface Filters {
  from: string;
  to: string;
  website_id: string;
  channel: string;
  campaign_id: string;
}

export function defaultFilters(now: Date = new Date()): Filters {
  const to = vnToday(now);
  return { from: addDays(to, -29), to, website_id: '', channel: '', campaign_id: '' };
}

function validateRange(f: Filters): string | null {
  if (!f.from || !f.to) return 'Chọn đủ ngày bắt đầu và kết thúc.';
  const span = daysBetween(f.from, f.to);
  if (span < 0) return 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.';
  if (span + 1 > MAX_RANGE_DAYS) return `Khoảng thời gian tối đa ${MAX_RANGE_DAYS} ngày.`;
  return null;
}

/* ------------------------------------------------------------------ KPI cards */

function Kpi({ value, label: text, hint }: { value: string; label: string; hint?: string }) {
  return (
    <div className="stat-card kpi-card" title={hint}>
      <span className={value === NA ? 'stat-value kpi-na' : 'stat-value'}>{value}</span>
      <span className="stat-label">{text}</span>
    </div>
  );
}

/** KPI cards. Every `null` from the API is shown as "N/A" — never estimated. */
export function KpiCards({ summary: s }: { summary: AnalyticsSummary }) {
  return (
    <>
      <div className="stat-grid" aria-label="Chỉ số chính">
        <Kpi value={formatCount(s.clicks)} label="Click (đã lọc bot)" />
        <Kpi value={formatCount(s.orders_approved)} label="Đơn approved" />
        <Kpi value={formatCount(s.orders_pending)} label="Đơn pending" />
        <Kpi value={formatCount(s.orders_rejected)} label="Đơn rejected" />
        <Kpi value={formatCount(s.orders_reversed)} label="Đơn reversed" />
        <Kpi value={formatVnd(s.commission_approved)} label="Hoa hồng approved" />
        <Kpi value={formatVnd(s.commission_pending)} label="Hoa hồng pending" />
        <Kpi value={formatPercent(s.conversion_rate)} label="Tỷ lệ chuyển đổi" hint="Đơn approved / click" />
        <Kpi value={s.epc === null ? NA : formatVnd(s.epc)} label="EPC (hoa hồng / click)" />
        <Kpi value={formatPercent(s.roi)} label="ROI" hint="Chỉ có khi chọn chiến dịch có ngân sách" />
        <Kpi value={formatPercent(s.ctr)} label="CTR" hint="Không có nguồn lượt hiển thị" />
        <Kpi value={formatCount(s.bot_clicks_filtered)} label="Click bot đã loại" />
        <Kpi value={formatCount(s.orders_unattributed)} label="Đơn chưa gán bài" />
        <Kpi value={formatCount(s.posts_published)} label="Bài đã đăng" />
      </div>
      {s.notes.length > 0 && (
        <ul className="notes-list" aria-label="Ghi chú số liệu">
          {s.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ breakdown */

type SortKey = 'name' | 'clicks' | 'orders_approved' | 'orders_pending' | 'orders_rejected' | 'orders_reversed' | 'commission_approved' | 'commission_pending' | 'conversion_rate' | 'epc';

const COLUMNS: { key: SortKey; label: string; num: boolean }[] = [
  { key: 'name', label: 'Tên', num: false },
  { key: 'clicks', label: 'Click', num: true },
  { key: 'orders_approved', label: 'Approved', num: true },
  { key: 'orders_pending', label: 'Pending', num: true },
  { key: 'orders_rejected', label: 'Rejected', num: true },
  { key: 'orders_reversed', label: 'Reversed', num: true },
  { key: 'commission_approved', label: 'HH approved', num: true },
  { key: 'commission_pending', label: 'HH pending', num: true },
  { key: 'conversion_rate', label: 'Chuyển đổi', num: true },
  { key: 'epc', label: 'EPC', num: true },
];

function sortValue(r: BreakdownRow, k: SortKey): number | string {
  if (k === 'name') return r.name.toLowerCase();
  const v = r[k];
  if (v === null || v === undefined) return Number.NEGATIVE_INFINITY;
  return typeof v === 'string' ? Number(v) : v;
}

export function sortRows(rows: BreakdownRow[], key: SortKey, dir: 'asc' | 'desc'): BreakdownRow[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (va < vb) return -1 * sign;
    if (va > vb) return 1 * sign;
    return 0;
  });
}

function rowLink(by: BreakdownBy, r: BreakdownRow) {
  if (by === 'posts') return <Link to={`/posts/${r.id}`}>Bài #{r.id}</Link>;
  if (by === 'destinations') return <Link to={`/destinations/${r.id}`}>{r.name}</Link>;
  return <span>{r.name}</span>;
}

export function BreakdownTable({ by, rows }: { by: BreakdownBy; rows: BreakdownRow[] }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'commission_approved', dir: 'desc' });
  const sorted = useMemo(() => sortRows(rows, sort.key, sort.dir), [rows, sort]);
  const maxCommission = Math.max(0, ...rows.map((r) => Number(r.commission_approved) || 0));
  const toggle = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }));
  if (rows.length === 0) return <Empty>Không có dữ liệu trong khoảng thời gian này.</Empty>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={c.num ? 'num' : undefined}
                aria-sort={sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
              >
                <button type="button" className="th-sort" onClick={() => toggle(c.key)}>
                  {c.label}
                  {sort.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const share = maxCommission > 0 ? Math.round((100 * (Number(r.commission_approved) || 0)) / maxCommission) : 0;
            return (
              <tr key={r.id}>
                <td>{rowLink(by, r)}</td>
                <td className="num">{formatCount(r.clicks)}</td>
                <td className="num">{formatCount(r.orders_approved)}</td>
                <td className="num">{formatCount(r.orders_pending)}</td>
                <td className="num">{formatCount(r.orders_rejected)}</td>
                <td className="num">{formatCount(r.orders_reversed)}</td>
                <td className="num">
                  {formatVnd(r.commission_approved)}
                  <svg className="bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                    <rect className="bar-bg" x="0" y="0" width="100" height="6" />
                    <rect className="bar-fill" x="0" y="0" width={share} height="6" />
                  </svg>
                </td>
                <td className="num">{formatVnd(r.commission_pending)}</td>
                <td className="num">{formatPercent(r.conversion_rate)}</td>
                <td className="num">{r.epc === null ? NA : formatVnd(r.epc)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ recommendations */

export function RecommendationsPanel({ rec, campaignId }: { rec: Recommendations; campaignId: string }) {
  const names = new Map(rec.websites.map((w) => [String(w.id), w.name]));
  return (
    <div aria-live="polite">
      {rec.status === 'insufficient_data' ? (
        <div className="alert alert-warn" role="status">
          <strong>{rec.message}</strong>
          <div className="small">
            Ngưỡng: mỗi website cần tối thiểu {rec.min_clicks ?? '?'} click và {rec.min_orders ?? '?'} đơn approved, và cần ít nhất 2
            website đạt ngưỡng mới đưa ra đề xuất.
          </div>
        </div>
      ) : (
        <>
          <p>{rec.message}</p>
          {rec.suggested_allocation && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Website</th>
                    <th scope="col" className="num">
                      Tỷ trọng đề xuất
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(rec.suggested_allocation).map(([id, pct]) => (
                    <tr key={id}>
                      <td>{names.get(id) ?? `#${id}`}</td>
                      <td className="num">{pct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="small">
            Hệ thống <strong>không tự áp dụng</strong> đề xuất.{' '}
            {campaignId ? (
              <Link to={`/campaigns/${campaignId}`}>Mở chiến dịch để chỉnh phân bổ thủ công</Link>
            ) : (
              'Chọn một chiến dịch ở bộ lọc để mở trang chiến dịch và chỉnh phân bổ thủ công.'
            )}
          </p>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ page */

const TABS: { by: BreakdownBy; label: string }[] = [
  { by: 'websites', label: 'Theo website' },
  { by: 'destinations', label: 'Theo nhóm/kênh' },
  { by: 'posts', label: 'Theo bài' },
];

const EXPORTS: { kind: ExportKind; label: string }[] = [
  { kind: 'websites', label: 'CSV website' },
  { kind: 'destinations', label: 'CSV nhóm/kênh' },
  { kind: 'posts', label: 'CSV bài' },
  { kind: 'orders', label: 'CSV đơn hàng' },
];

export function AnalyticsPage() {
  const [draft, setDraft] = useState<Filters>(() => defaultFilters());
  const [applied, setApplied] = useState<Filters>(draft);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [tab, setTab] = useState<BreakdownBy>('websites');
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [exportError, setExportError] = useState<unknown>(null);

  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allCampaigns()]), []);
  const [websites, campaigns] = refs.data ?? [[], []];

  const range = vnDateRangeToIso(applied.from, applied.to);
  const query: Query = {
    ...range,
    website_id: applied.website_id,
    channel: applied.channel,
    campaign_id: applied.campaign_id,
  };
  const key = JSON.stringify(query);
  const summary = useAsync(() => api.analyticsSummary(query), [key]);
  const breakdown = useAsync(() => api.analyticsBreakdown(tab, query), [key, tab]);
  const rec = useAsync(
    () => api.analyticsRecommendations({ ...range, campaign_id: applied.campaign_id }),
    [range.start, range.end, applied.campaign_id],
  );

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setDraft((s) => ({ ...s, [k]: v }));
  const apply = (e: FormEvent) => {
    e.preventDefault();
    const err = validateRange(draft);
    setRangeError(err);
    if (!err) setApplied(draft);
  };

  const doExport = async (kind: ExportKind) => {
    setExporting(kind);
    setExportError(null);
    try {
      const blob = await api.analyticsExport(kind, range.start, range.end);
      downloadBlob(`${kind}-${applied.from}-${applied.to}.csv`, blob);
    } catch (err) {
      setExportError(err);
    } finally {
      setExporting(null);
    }
  };

  return (
    <>
      <PageHeader title="Analytics">
        <p className="muted">
          Số liệu thật: click qua link redirect (đã lọc bot), đơn từ nguồn affiliate. Chỉ số không có nguồn dữ liệu hiển thị{' '}
          <strong>N/A</strong>, không ước tính.
        </p>
      </PageHeader>

      <form className="filters" onSubmit={apply} aria-label="Bộ lọc analytics">
        <Field label="Từ ngày" htmlFor="an-from" required>
          <input id="an-from" type="date" value={draft.from} onChange={(e) => set('from', e.target.value)} required />
        </Field>
        <Field label="Đến ngày" htmlFor="an-to" required>
          <input id="an-to" type="date" value={draft.to} onChange={(e) => set('to', e.target.value)} required />
        </Field>
        <Field label="Website" htmlFor="an-website">
          <select id="an-website" value={draft.website_id} onChange={(e) => set('website_id', e.target.value)}>
            <option value="">Tất cả</option>
            {websites.map((w) => (
              <option key={w.id} value={w.id}>
                {w.domain}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kênh" htmlFor="an-channel">
          <select id="an-channel" value={draft.channel} onChange={(e) => set('channel', e.target.value)}>
            <option value="">Tất cả</option>
            {CHANNELS.map((c) => (
              <option key={c} value={c}>
                {label(CHANNEL_LABELS, c)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Chiến dịch" htmlFor="an-campaign">
          <select id="an-campaign" value={draft.campaign_id} onChange={(e) => set('campaign_id', e.target.value)}>
            <option value="">Tất cả</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className="btn btn-primary">
          Áp dụng
        </button>
      </form>
      {rangeError && (
        <div className="alert alert-error" role="alert">
          {rangeError}
        </div>
      )}
      <ErrorBox error={refs.error} onRetry={refs.reload} title="Không tải được danh sách website/chiến dịch" />

      <section className="card" aria-labelledby="an-kpi">
        <h2 id="an-kpi">
          Tổng quan{' '}
          <span className="muted small">
            ({vnDateLabel(applied.from)} – {vnDateLabel(applied.to)}, giờ VN)
          </span>
        </h2>
        {summary.loading && !summary.data && <Loading />}
        <ErrorBox error={summary.error} onRetry={summary.reload} />
        {summary.data && <KpiCards summary={summary.data} />}
      </section>

      <section className="card" aria-labelledby="an-breakdown">
        <h2 id="an-breakdown">Phân tích chi tiết</h2>
        <div className="tabs" role="tablist" aria-label="Phân tích theo">
          {TABS.map((t) => (
            <button
              key={t.by}
              type="button"
              role="tab"
              id={`an-tab-${t.by}`}
              aria-selected={tab === t.by}
              aria-controls="an-tabpanel"
              className="tab"
              onClick={() => setTab(t.by)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="an-tabpanel" aria-labelledby={`an-tab-${tab}`}>
          {breakdown.loading && <Loading />}
          <ErrorBox error={breakdown.error} onRetry={breakdown.reload} />
          {breakdown.data && !breakdown.loading && <BreakdownTable key={tab} by={tab} rows={breakdown.data} />}
        </div>
      </section>

      <div className="two-col">
        <section className="card" aria-labelledby="an-rec">
          <h2 id="an-rec">Đề xuất phân bổ website</h2>
          {rec.loading && !rec.data && <Loading />}
          <ErrorBox error={rec.error} onRetry={rec.reload} />
          {rec.data && <RecommendationsPanel rec={rec.data} campaignId={applied.campaign_id} />}
        </section>
        <section className="card" aria-labelledby="an-export">
          <h2 id="an-export">Xuất CSV</h2>
          <p className="muted small">
            Xuất theo khoảng thời gian đang áp dụng ({vnDateLabel(applied.from)} – {vnDateLabel(applied.to)}); máy chủ không áp dụng bộ lọc website/kênh/chiến dịch
            cho file CSV.
          </p>
          <div className="page-actions">
            {EXPORTS.map((x) => (
              <button key={x.kind} type="button" className="btn" disabled={exporting !== null} onClick={() => void doExport(x.kind)}>
                {exporting === x.kind ? 'Đang tải…' : x.label}
              </button>
            ))}
          </div>
          <ErrorBox error={exportError} title="Không xuất được CSV" />
        </section>
      </div>
    </>
  );
}
