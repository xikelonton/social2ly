import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/endpoints';
import { CHANNEL_LABELS, CONTENT_TYPE_LABELS, label, reasonLabel } from '../lib/labels';
import { formatVN } from '../lib/datetime';
import { useAsync } from '../lib/useAsync';
import { useIdempotencyKey } from '../lib/useIdempotencyKey';
import {
  BANNER_SIZES,
  type BannerSize,
  type Brand,
  type Campaign,
  type Destination,
  type GenerateIn,
  type GenerateResult,
  type Website,
} from '../types/api';
import { PermissionBadge, ReasonList } from './content';
import { Empty, ErrorBox, Loading, Modal } from './ui';

/** Why a destination cannot be selected for generation (empty = selectable). Mirrors the server guard. */
export function destinationBlockers(d: Destination): string[] {
  const out: string[] = [];
  if (!d.enabled) out.push('destination_disabled');
  if (d.permission_status !== 'allowed') out.push('destination_not_allowed');
  if (!d.allows_affiliate) out.push('destination_no_affiliate');
  if (d.paused_reason) out.push('destination_paused');
  return out;
}

function toggle(set: number[], id: number): number[] {
  return set.includes(id) ? set.filter((x) => x !== id) : [...set, id];
}

const STEPS = ['Chọn voucher', 'Chọn nhóm/kênh', 'Tùy chọn', 'Kết quả'];

export function GenerateWizard({
  campaign,
  websites,
  brands,
  onClose,
  onGenerated,
}: {
  campaign: Campaign;
  websites: Website[];
  brands: Brand[];
  onClose: () => void;
  onGenerated?: (r: GenerateResult) => void;
}) {
  const [step, setStep] = useState(0);
  const [brandFilter, setBrandFilter] = useState(campaign.brand_id ? String(campaign.brand_id) : '');
  const [websiteFilter, setWebsiteFilter] = useState('');
  const [voucherIds, setVoucherIds] = useState<number[]>([]);
  const [destIds, setDestIds] = useState<number[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [bannerSize, setBannerSize] = useState<BannerSize | ''>('1080x1080');
  const [proposeSchedule, setProposeSchedule] = useState(true);
  const [contentType, setContentType] = useState<'offer' | 'guide'>('offer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<GenerateResult | null>(null);
  const keyFor = useIdempotencyKey();

  const vouchers = useAsync(
    () => api.vouchers({ status: 'verified', brand_id: brandFilter, website_id: websiteFilter, sort: 'expires_at', page: 1, page_size: 100 }),
    [brandFilter, websiteFilter],
  );
  const dests = useAsync(() => api.allDestinations(), []);
  const templates = useAsync(() => api.allTemplates(), []);
  const siteById = new Map(websites.map((w) => [w.id, w]));
  const destById = new Map((dests.data ?? []).map((d) => [d.id, d]));
  const voucherTitle = new Map((vouchers.data?.items ?? []).map((v) => [v.id, v.title]));
  const activeTemplates = (templates.data ?? []).filter(
    (t) => t.active && t.content_type === contentType && (!campaign.brand_id || !t.brand_id || t.brand_id === campaign.brand_id),
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body: GenerateIn = {
      voucher_ids: voucherIds,
      destination_ids: destIds,
      template_id: templateId ? Number(templateId) : null,
      banner_size: bannerSize || null,
      propose_schedule: proposeSchedule,
      content_type: contentType,
    };
    setBusy(true);
    setError(null);
    try {
      const r = await api.generatePosts(campaign.id, body, keyFor({ campaign: campaign.id, ...body }));
      setResult(r);
      setStep(3);
      onGenerated?.(r);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Tạo bài: ${campaign.name}`} onClose={onClose} wide>
      <ol className="wizard-steps" aria-label="Các bước">
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? 'is-current' : i < step ? 'is-done' : ''} aria-current={i === step ? 'step' : undefined}>
            {i + 1}. {s}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <section aria-label="Chọn voucher">
          <div className="filters">
            <div className="field">
              <label htmlFor="gw-brand">Brand</label>
              <select id="gw-brand" value={brandFilter} onChange={(e) => setBrandFilter(e.target.value)} disabled={!!campaign.brand_id}>
                <option value="">Tất cả</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="gw-site">Website</label>
              <select id="gw-site" value={websiteFilter} onChange={(e) => setWebsiteFilter(e.target.value)}>
                <option value="">Tất cả</option>
                {websites.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.domain}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="muted small">Chỉ hiển thị voucher đã xác minh. Cùng một ưu đãi ở nhiều website sẽ được chọn 1 website theo phân bổ.</p>
          {vouchers.loading && !vouchers.data && <Loading />}
          <ErrorBox error={vouchers.error} onRetry={vouchers.reload} />
          {vouchers.data && vouchers.data.items.length === 0 && <Empty>Không có voucher đã xác minh phù hợp.</Empty>}
          {vouchers.data && vouchers.data.items.length > 0 && (
            <ul className="pick-list">
              {vouchers.data.items.map((v) => (
                <li key={v.id}>
                  <label className="pick-item">
                    <input type="checkbox" checked={voucherIds.includes(v.id)} onChange={() => setVoucherIds((s) => toggle(s, v.id))} />
                    <span>
                      <strong>{v.title}</strong>
                      <span className="muted small">
                        {' '}
                        · {siteById.get(v.website_id)?.domain ?? `#${v.website_id}`} · HSD {formatVN(v.expires_at)}
                      </span>
                      {v.eligibility.length > 0 && <ReasonList reasons={v.eligibility} compact ariaLabel="Voucher chưa đủ điều kiện" />}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="form-actions">
            <span className="muted small">Đã chọn {voucherIds.length} voucher</span>
            <button type="button" className="btn" onClick={onClose}>
              Hủy
            </button>
            <button type="button" className="btn btn-primary" disabled={voucherIds.length === 0} onClick={() => setStep(1)}>
              Tiếp ›
            </button>
          </div>
        </section>
      )}

      {step === 1 && (
        <section aria-label="Chọn nhóm/kênh">
          <p className="muted small">Chỉ chọn được nhóm/kênh đã xác minh cho phép affiliate. Nhóm chưa xác minh bị khóa.</p>
          {dests.loading && !dests.data && <Loading />}
          <ErrorBox error={dests.error} onRetry={dests.reload} />
          {dests.data && dests.data.length === 0 && <Empty>Chưa có nhóm/kênh. Thêm ở mục Groups/Channels.</Empty>}
          {dests.data && dests.data.length > 0 && (
            <ul className="pick-list">
              {dests.data.map((d) => {
                const blockers = destinationBlockers(d);
                const disabled = blockers.length > 0;
                return (
                  <li key={d.id}>
                    <label className={disabled ? 'pick-item is-disabled' : 'pick-item'}>
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={destIds.includes(d.id)}
                        onChange={() => setDestIds((s) => toggle(s, d.id))}
                        aria-describedby={disabled ? `gw-dest-why-${d.id}` : undefined}
                      />
                      <span>
                        <strong>{d.name}</strong> <span className="muted small">· {label(CHANNEL_LABELS, d.channel)}</span>{' '}
                        <PermissionBadge status={d.permission_status} />
                        {disabled && (
                          <span id={`gw-dest-why-${d.id}`} className="small error-text block">
                            {blockers.map(reasonLabel).join('; ')}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="form-actions">
            <span className="muted small">Đã chọn {destIds.length} nhóm/kênh</span>
            <button type="button" className="btn" onClick={() => setStep(0)}>
              ‹ Quay lại
            </button>
            <button type="button" className="btn btn-primary" disabled={destIds.length === 0} onClick={() => setStep(2)}>
              Tiếp ›
            </button>
          </div>
        </section>
      )}

      {step === 2 && (
        <form onSubmit={submit} aria-label="Tùy chọn tạo bài">
          <ErrorBox error={error} />
          <fieldset className="role-set">
            <legend>Loại nội dung</legend>
            {(['offer', 'guide'] as const).map((ct) => (
              <label key={ct}>
                <input type="radio" name="gw-ct" value={ct} checked={contentType === ct} onChange={() => setContentType(ct)} />
                {label(CONTENT_TYPE_LABELS, ct)}
              </label>
            ))}
          </fieldset>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="gw-template">Template</label>
              <select id="gw-template" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">Mặc định của hệ thống</option>
                {activeTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.channel ? ` (${label(CHANNEL_LABELS, t.channel)})` : ''}
                  </option>
                ))}
              </select>
              <ErrorBox error={templates.error} />
            </div>
            <div className="field">
              <label htmlFor="gw-banner">Banner</label>
              <select id="gw-banner" value={bannerSize} onChange={(e) => setBannerSize(e.target.value as BannerSize | '')}>
                {BANNER_SIZES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
                <option value="">Không tạo banner</option>
              </select>
            </div>
          </div>
          <div className="field field-check">
            <label>
              <input type="checkbox" checked={proposeSchedule} onChange={(e) => setProposeSchedule(e.target.checked)} />
              Đề xuất giờ đăng (theo giới hạn từng nhóm)
            </label>
          </div>
          <p className="muted small">
            {voucherIds.length} voucher × {destIds.length} nhóm/kênh. Bài tạo ra ở trạng thái Nháp, cần gửi duyệt và được duyệt trước khi lên lịch.
          </p>
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setStep(1)} disabled={busy}>
              ‹ Quay lại
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Đang tạo…' : 'Tạo bài'}
            </button>
          </div>
        </form>
      )}

      {step === 3 && result && (
        <section aria-label="Kết quả tạo bài">
          <div className={result.created_post_ids.length ? 'alert alert-success' : 'alert alert-warn'} role="status">
            Đã tạo {result.created_post_ids.length} bài, bỏ qua {result.skipped.length}.
          </div>
          {result.created_post_ids.length > 0 && (
            <>
              <h3>Bài đã tạo</h3>
              <ul className="inline-list">
                {result.created_post_ids.map((id) => (
                  <li key={id}>
                    <Link to={`/posts/${id}`}>Bài #{id}</Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {result.skipped.length > 0 && (
            <>
              <h3>Bỏ qua</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Voucher</th>
                      <th scope="col">Nhóm/kênh</th>
                      <th scope="col">Lý do</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.skipped.map((s, i) => (
                      <tr key={`${s.voucher_id}-${s.destination_id}-${i}`}>
                        <td>{voucherTitle.get(s.voucher_id) ?? `#${s.voucher_id}`}</td>
                        <td>{destById.get(s.destination_id)?.name ?? `#${s.destination_id}`}</td>
                        <td>
                          <ReasonList reasons={s.reasons} compact />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="form-actions">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Đóng
            </button>
          </div>
        </section>
      )}
    </Modal>
  );
}
