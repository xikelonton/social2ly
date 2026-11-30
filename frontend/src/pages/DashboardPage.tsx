import { Link } from 'react-router-dom';
import { api } from '../api/endpoints';
import { Badge, Empty, ErrorBox, Loading, PageHeader, StatusBadge } from '../components/ui';
import { useAsync } from '../lib/useAsync';
import { formatVN, parseApiDate, relativeToNow, toVnIso } from '../lib/datetime';
import { JOB_STATUS_LABELS, label, VOUCHER_STATUS_LABELS } from '../lib/labels';
import { VOUCHER_STATUSES, type Voucher, type Website } from '../types/api';

const SAMPLE = 100;

interface LinkWarning {
  voucher: Voucher;
  issues: string[];
}

function linkIssues(v: Voucher): string[] {
  const out: string[] = [];
  if (!v.source_url) out.push('Thiếu URL nguồn');
  if (!v.landing_url) out.push('Thiếu URL landing');
  if (v.stale) out.push('Nguồn đồng bộ đã cũ');
  if (v.eligibility.includes('website_disabled')) out.push('Website đang tắt');
  return out;
}

async function loadDashboard() {
  const now = new Date();
  const in48h = new Date(now.getTime() + 48 * 3600 * 1000);
  const [counts, expiringPage, websites, verified, pending] = await Promise.all([
    Promise.all(VOUCHER_STATUSES.map((s) => api.vouchers({ status: s, page_size: 1 }).then((r) => [s, r.total] as const))),
    api.vouchers({ expires_before: toVnIso(in48h), sort: 'expires_at', page_size: SAMPLE }),
    api.allWebsites(),
    api.vouchers({ status: 'verified', sort: 'expires_at', page_size: SAMPLE }),
    api.vouchers({ status: 'pending_review', page_size: SAMPLE }),
  ]);
  const expiring = expiringPage.items.filter((v) => {
    const d = parseApiDate(v.expires_at);
    return d !== null && d > now && v.status !== 'revoked' && v.status !== 'expired';
  });
  const seen = new Set<number>();
  const warnings: LinkWarning[] = [];
  for (const v of [...verified.items, ...pending.items]) {
    if (seen.has(v.id)) continue;
    seen.add(v.id);
    const issues = linkIssues(v);
    if (issues.length) warnings.push({ voucher: v, issues });
  }
  return {
    counts: Object.fromEntries(counts) as Record<string, number>,
    expiring,
    websites,
    warnings,
    sampled: verified.total > SAMPLE || pending.total > SAMPLE,
  };
}

export function DashboardPage() {
  const { data, error, loading, reload } = useAsync(loadDashboard, []);
  const siteName = (id: number, sites: Website[]) => sites.find((w) => w.id === id)?.domain ?? `#${id}`;

  return (
    <>
      <PageHeader
        title="Dashboard"
        actions={
          <button type="button" className="btn" onClick={reload} disabled={loading}>
            Làm mới
          </button>
        }
      >
        <p className="muted">Số liệu vận hành M1. Chưa có số liệu click/đơn/hoa hồng thực tế (sẽ có từ M4).</p>
      </PageHeader>
      {loading && !data && <Loading />}
      <ErrorBox error={error} onRetry={reload} />
      {data && (
        <>
          <section aria-labelledby="dash-counts">
            <h2 id="dash-counts">Voucher theo trạng thái</h2>
            <div className="stat-grid">
              {VOUCHER_STATUSES.map((s) => (
                <Link key={s} to={`/vouchers?status=${s}`} className="stat-card">
                  <span className="stat-value">{data.counts[s] ?? 0}</span>
                  <span className="stat-label">{label(VOUCHER_STATUS_LABELS, s)}</span>
                </Link>
              ))}
            </div>
          </section>

          <div className="two-col">
            <section className="card" aria-labelledby="dash-expiring">
              <h2 id="dash-expiring">Sắp hết hạn trong 48 giờ</h2>
              {data.expiring.length === 0 ? (
                <Empty>Không có voucher nào sắp hết hạn trong 48 giờ.</Empty>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Voucher</th>
                        <th scope="col">Website</th>
                        <th scope="col">Hết hạn</th>
                        <th scope="col">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.expiring.map((v) => (
                        <tr key={v.id}>
                          <td>
                            <Link to={`/vouchers/${v.id}`}>{v.title}</Link>
                          </td>
                          <td>{siteName(v.website_id, data.websites)}</td>
                          <td>
                            {formatVN(v.expires_at)} <span className="muted">({relativeToNow(v.expires_at)})</span>
                          </td>
                          <td>
                            <StatusBadge status={v.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="card" aria-labelledby="dash-links">
              <h2 id="dash-links">Cảnh báo link / nguồn</h2>
              {data.warnings.length === 0 ? (
                <Empty>Không có cảnh báo.</Empty>
              ) : (
                <ul className="warning-list">
                  {data.warnings.map(({ voucher, issues }) => (
                    <li key={voucher.id}>
                      <Link to={`/vouchers/${voucher.id}`}>{voucher.title}</Link>{' '}
                      <span className="muted">({siteName(voucher.website_id, data.websites)})</span>
                      <div>
                        {issues.map((i) => (
                          <Badge key={i} tone="badge-amber">
                            {i}
                          </Badge>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="muted small">
                Kiểm tra trên tối đa {SAMPLE} voucher đã xác minh và {SAMPLE} voucher chờ bổ sung
                {data.sampled ? ' (có nhiều hơn — xem danh sách Vouchers để lọc đầy đủ).' : '.'}
              </p>
            </section>
          </div>

          <section className="card" aria-labelledby="dash-sites">
            <h2 id="dash-sites">Websites — đồng bộ gần nhất</h2>
            {data.websites.length === 0 ? (
              <Empty>
                Chưa có website. <Link to="/websites">Thêm website</Link>
              </Empty>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Domain</th>
                      <th scope="col">Bật</th>
                      <th scope="col">Adapter</th>
                      <th scope="col">Đồng bộ gần nhất</th>
                      <th scope="col">Trạng thái</th>
                      <th scope="col">Lỗi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.websites.map((w) => (
                      <tr key={w.id}>
                        <td>{w.domain}</td>
                        <td>{w.enabled ? <Badge tone="badge-green">Bật</Badge> : <Badge tone="badge-red">Tắt</Badge>}</td>
                        <td>{w.adapter_type}</td>
                        <td>{formatVN(w.last_sync_at)}</td>
                        <td>
                          <StatusBadge status={w.last_sync_status} labels={JOB_STATUS_LABELS} />
                        </td>
                        <td className="error-text">{w.last_sync_error ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
