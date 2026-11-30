import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { fieldErrors } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { PermissionBadge, ReasonDialog } from '../components/content';
import { Badge, Empty, ErrorBox, ExtLink, Field, Loading, Modal, PageHeader, Pagination } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { CHANNEL_LABELS, label, PERMISSION_STATUS_LABELS } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import {
  CHANNELS,
  PERMISSION_STATUSES,
  type Channel,
  type Destination,
  type DestinationCreate,
  type DestinationPatch,
} from '../types/api';

const PAGE_SIZE = 25;

interface FormState {
  channel: Channel;
  name: string;
  url: string;
  rules_text: string;
  max_posts_per_window: string;
  window_minutes: string;
  dedup_window_days: string;
  allowed_brand_slugs: string;
  use_redirect: boolean;
  enabled: boolean;
  notes: string;
}

function toForm(d?: Destination): FormState {
  return {
    channel: (d?.channel as Channel) ?? 'facebook_group',
    name: d?.name ?? '',
    url: d?.url ?? 'https://www.facebook.com/groups/',
    rules_text: d?.rules_text ?? '',
    max_posts_per_window: String(d?.max_posts_per_window ?? 1),
    window_minutes: String(d?.window_minutes ?? 1440),
    dedup_window_days: String(d?.dedup_window_days ?? 7),
    allowed_brand_slugs: (d?.allowed_brand_slugs ?? []).join(', '),
    use_redirect: d?.use_redirect ?? false,
    enabled: d?.enabled ?? true,
    notes: d?.notes ?? '',
  };
}

export function parseSlugs(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[\s,]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
}

function intIn(v: string, min: number, max: number, name: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} phải là số nguyên ${min}-${max}`);
  return n;
}

export function DestinationForm({ destination, onDone }: { destination?: Destination; onDone: (changed: boolean) => void }) {
  const [initial] = useState(() => toForm(destination));
  const [f, setF] = useState<FormState>(initial);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errs = fieldErrors(error);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const isEdit = !!destination;
  const reverify =
    isEdit && destination.permission_status === 'allowed' && (f.rules_text !== initial.rules_text || f.url !== initial.url);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const limits = {
        max_posts_per_window: intIn(f.max_posts_per_window, 1, 50, 'Số bài tối đa / khung'),
        window_minutes: intIn(f.window_minutes, 10, 43200, 'Khung thời gian (phút)'),
        dedup_window_days: intIn(f.dedup_window_days, 0, 365, 'Chống trùng (ngày)'),
      };
      if (!isEdit) {
        const body: DestinationCreate = {
          channel: f.channel,
          name: f.name.trim(),
          url: f.url.trim(),
          rules_text: f.rules_text,
          ...limits,
          allowed_brand_slugs: parseSlugs(f.allowed_brand_slugs),
          use_redirect: f.use_redirect,
          notes: f.notes,
        };
        await api.createDestination(body);
      } else {
        const body: DestinationPatch = { version: destination.version };
        if (f.name !== initial.name) body.name = f.name.trim();
        if (f.url !== initial.url) body.url = f.url.trim();
        if (f.rules_text !== initial.rules_text) body.rules_text = f.rules_text;
        if (f.max_posts_per_window !== initial.max_posts_per_window) body.max_posts_per_window = limits.max_posts_per_window;
        if (f.window_minutes !== initial.window_minutes) body.window_minutes = limits.window_minutes;
        if (f.dedup_window_days !== initial.dedup_window_days) body.dedup_window_days = limits.dedup_window_days;
        if (f.allowed_brand_slugs !== initial.allowed_brand_slugs) body.allowed_brand_slugs = parseSlugs(f.allowed_brand_slugs);
        if (f.use_redirect !== initial.use_redirect) body.use_redirect = f.use_redirect;
        if (f.enabled !== initial.enabled) body.enabled = f.enabled;
        if (f.notes !== initial.notes) body.notes = f.notes;
        if (Object.keys(body).length === 1) {
          onDone(false);
          return;
        }
        await api.patchDestination(destination.id, body);
      }
      onDone(true);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Modal title={isEdit ? `Sửa: ${destination.name}` : 'Thêm nhóm/kênh'} onClose={() => onDone(false)} wide>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        {reverify && (
          <div className="alert alert-warn" role="note">
            Nhóm này đang <strong>được phép đăng</strong>. Đổi nội quy hoặc URL sẽ đưa nhóm về <strong>chưa xác minh</strong>{' '}
            và cần xác minh lại trước khi đăng tiếp.
          </div>
        )}
        {isEdit && f.enabled !== initial.enabled && !f.enabled && (
          <div className="alert alert-warn" role="note">
            Tắt kênh sẽ <strong>hủy các bài đang chờ</strong> (nháp, chờ duyệt, đã lên lịch) của kênh này.
          </div>
        )}
        <div className="form-grid">
          <Field label="Kênh" htmlFor="d-channel" required error={errs.channel} hint={isEdit ? 'Không đổi được loại kênh' : undefined}>
            <select id="d-channel" value={f.channel} onChange={(e) => set('channel', e.target.value as Channel)} disabled={isEdit}>
              {CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {label(CHANNEL_LABELS, c)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Tên" htmlFor="d-name" required error={errs.name}>
            <input id="d-name" value={f.name} onChange={(e) => set('name', e.target.value)} required maxLength={255} />
          </Field>
          <Field
            label="URL"
            htmlFor="d-url"
            required
            error={errs.url}
            hint={f.channel === 'telegram_channel' ? 'https://t.me/<kênh>' : 'https://www.facebook.com/groups/<id> hoặc trang'}
          >
            <input id="d-url" type="url" value={f.url} onChange={(e) => set('url', e.target.value)} required maxLength={500} />
          </Field>
          <Field label="Số bài tối đa / khung" htmlFor="d-max" error={errs.max_posts_per_window} hint="1-50">
            <input id="d-max" type="number" min={1} max={50} value={f.max_posts_per_window} onChange={(e) => set('max_posts_per_window', e.target.value)} />
          </Field>
          <Field label="Khung thời gian (phút)" htmlFor="d-window" error={errs.window_minutes} hint="10-43200; 1440 = 1 ngày">
            <input id="d-window" type="number" min={10} max={43200} value={f.window_minutes} onChange={(e) => set('window_minutes', e.target.value)} />
          </Field>
          <Field label="Chống trùng ưu đãi (ngày)" htmlFor="d-dedup" error={errs.dedup_window_days} hint="0-365">
            <input id="d-dedup" type="number" min={0} max={365} value={f.dedup_window_days} onChange={(e) => set('dedup_window_days', e.target.value)} />
          </Field>
          <Field label="Brand được phép (slug)" htmlFor="d-brands" error={errs.allowed_brand_slugs} hint="Cách nhau bởi dấu phẩy; để trống = mọi brand">
            <input id="d-brands" value={f.allowed_brand_slugs} onChange={(e) => set('allowed_brand_slugs', e.target.value)} placeholder="highlands, phuclong" />
          </Field>
        </div>
        <div className="field field-check">
          <label>
            <input type="checkbox" checked={f.use_redirect} onChange={(e) => set('use_redirect', e.target.checked)} />
            Dùng link chuyển hướng đo click (/r/…)
          </label>
        </div>
        {isEdit && (
          <div className="field field-check">
            <label>
              <input type="checkbox" checked={f.enabled} onChange={(e) => set('enabled', e.target.checked)} />
              Đang bật
            </label>
          </div>
        )}
        <Field label="Nội quy nhóm" htmlFor="d-rules" error={errs.rules_text} hint="Dán nội quy liên quan tới quảng bá/affiliate">
          <textarea id="d-rules" rows={4} value={f.rules_text} onChange={(e) => set('rules_text', e.target.value)} maxLength={10000} />
        </Field>
        <Field label="Ghi chú" htmlFor="d-notes" error={errs.notes}>
          <textarea id="d-notes" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} maxLength={5000} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={() => onDone(false)} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang lưu…' : isEdit ? 'Lưu thay đổi' : 'Thêm'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function VerifyDestinationDialog({ destination, onDone }: { destination: Destination; onDone: (changed: boolean) => void }) {
  const [allows, setAllows] = useState(destination.allows_affiliate);
  const [evidence, setEvidence] = useState('');
  const [rules, setRules] = useState(destination.rules_text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const errs = fieldErrors(error);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.verifyDestination(destination.id, {
        version: destination.version,
        allows_affiliate: allows,
        evidence_ref: evidence.trim(),
        rules_text: rules !== destination.rules_text ? rules : null,
      });
      onDone(true);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Modal title={`Xác minh: ${destination.name}`} onClose={() => onDone(false)} wide>
      <form onSubmit={submit}>
        <p>
          Đọc kỹ nội quy nhóm và xác nhận nhóm <strong>cho phép</strong> chia sẻ khuyến mại/affiliate. Nếu không cho phép,
          bỏ chọn ô dưới — nhóm sẽ ở trạng thái “Không cho affiliate” và bị khóa đăng.
        </p>
        <ErrorBox error={error} />
        <div className="field field-check">
          <label>
            <input type="checkbox" checked={allows} onChange={(e) => setAllows(e.target.checked)} />
            Nhóm cho phép đăng affiliate/khuyến mại
          </label>
        </div>
        <Field
          label="Bằng chứng (evidence_ref)"
          htmlFor="dv-evidence"
          required
          error={errs.evidence_ref}
          hint="Link bài nội quy, ảnh chụp, hoặc xác nhận của admin nhóm (tối thiểu 3 ký tự)"
        >
          <input id="dv-evidence" value={evidence} onChange={(e) => setEvidence(e.target.value)} required minLength={3} maxLength={1000} />
        </Field>
        <Field label="Nội quy nhóm" htmlFor="dv-rules" error={errs.rules_text}>
          <textarea id="dv-rules" rows={5} value={rules} onChange={(e) => setRules(e.target.value)} maxLength={10000} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={() => onDone(false)} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || evidence.trim().length < 3}>
            {busy ? 'Đang lưu…' : 'Xác nhận'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function DestinationsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const channel = params.get('channel') ?? '';
  const permission_status = params.get('permission_status') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const list = useAsync(
    () => api.destinations({ channel, permission_status, page, page_size: PAGE_SIZE }),
    [channel, permission_status, page],
  );
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'edit' | 'verify' | 'revoke'; d: Destination } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const canManage = hasRole(user, 'operator', 'editor');

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next);
  };

  const done = (changed: boolean, msg: string) => {
    setDialog(null);
    if (changed) {
      setFlash(msg);
      list.reload();
    }
  };

  const data = list.data;
  return (
    <>
      <PageHeader
        title="Groups/Channels"
        actions={
          canManage && (
            <button type="button" className="btn btn-primary" onClick={() => setDialog({ kind: 'new' })}>
              + Thêm nhóm/kênh
            </button>
          )
        }
      >
        <p className="muted">
          <strong>Nhóm chưa xác minh bị khóa</strong> — chỉ nhóm đã xác minh cho phép affiliate mới tạo/lên lịch bài được.
          Đổi nội quy/URL của nhóm đã xác minh sẽ cần xác minh lại.
        </p>
      </PageHeader>
      {flash && (
        <div className="alert alert-success" role="status">
          {flash}
        </div>
      )}
      <div className="filters">
        <div className="field">
          <label htmlFor="df-channel">Kênh</label>
          <select id="df-channel" value={channel} onChange={(e) => update({ channel: e.target.value })}>
            <option value="">Tất cả</option>
            {CHANNELS.map((c) => (
              <option key={c} value={c}>
                {label(CHANNEL_LABELS, c)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="df-perm">Quyền đăng</label>
          <select id="df-perm" value={permission_status} onChange={(e) => update({ permission_status: e.target.value })}>
            <option value="">Tất cả</option>
            {PERMISSION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(PERMISSION_STATUS_LABELS, s)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {list.loading && !data && <Loading />}
      <ErrorBox error={list.error} onRetry={list.reload} />
      {data && data.items.length === 0 && <Empty>Chưa có nhóm/kênh nào phù hợp.</Empty>}
      {data && data.items.length > 0 && (
        <>
          <div className={list.loading ? 'table-wrap is-loading' : 'table-wrap'} aria-busy={list.loading}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Nhóm/kênh</th>
                  <th scope="col">Quyền đăng</th>
                  <th scope="col">Giới hạn</th>
                  <th scope="col">Brand</th>
                  <th scope="col">Kiểm tra</th>
                  {canManage && <th scope="col">Thao tác</th>}
                </tr>
              </thead>
              <tbody>
                {data.items.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>
                        <Link to={`/destinations/${d.id}`}>{d.name}</Link>
                      </strong>
                      <div className="muted small">
                        {label(CHANNEL_LABELS, d.channel)} · #{d.id}
                        {!d.enabled && (
                          <>
                            {' '}
                            <Badge tone="badge-dark">đang tắt</Badge>
                          </>
                        )}
                        {d.paused_reason && (
                          <>
                            {' '}
                            <Badge tone="badge-amber" title={d.paused_reason}>
                              tạm dừng
                            </Badge>
                          </>
                        )}
                        {d.channel !== 'facebook_group' && (
                          <>
                            {' '}
                            <Badge tone={d.has_credential ? 'badge-green' : 'badge-gray'}>
                              {d.has_credential ? 'đã có token' : 'chưa có token'}
                            </Badge>
                          </>
                        )}
                      </div>
                      <div className="truncate small">
                        <ExtLink href={d.url} />
                      </div>
                      {d.paused_reason && <div className="small error-text">Tạm dừng: {d.paused_reason}</div>}
                    </td>
                    <td>
                      <PermissionBadge status={d.permission_status} />
                      {d.permission_status !== 'allowed' && <div className="small error-text">Bị khóa đăng</div>}
                      {d.revoked_reason && <div className="muted small">Lý do: {d.revoked_reason}</div>}
                    </td>
                    <td className="small">
                      {d.max_posts_per_window} bài / {d.window_minutes} phút
                      <div className="muted">Chống trùng {d.dedup_window_days} ngày</div>
                    </td>
                    <td className="small">{d.allowed_brand_slugs.length ? d.allowed_brand_slugs.join(', ') : 'Mọi brand'}</td>
                    <td className="small">
                      {formatVN(d.checked_at)}
                      {d.evidence_ref && (
                        <div className="truncate">
                          <ExtLink href={d.evidence_ref}>{d.evidence_ref}</ExtLink>
                        </div>
                      )}
                    </td>
                    {canManage && (
                      <td className="nowrap">
                        <button type="button" className="btn btn-small" onClick={() => setDialog({ kind: 'edit', d })}>
                          Sửa
                        </button>{' '}
                        <button type="button" className="btn btn-small btn-primary" onClick={() => setDialog({ kind: 'verify', d })}>
                          {d.permission_status === 'allowed' ? 'Xác minh lại' : 'Xác minh'}
                        </button>{' '}
                        {d.permission_status !== 'revoked' && (
                          <button type="button" className="btn btn-small btn-danger" onClick={() => setDialog({ kind: 'revoke', d })}>
                            Thu hồi
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => update({ page: String(p) })} />
        </>
      )}
      {dialog?.kind === 'new' && <DestinationForm onDone={(c) => done(c, 'Đã thêm nhóm/kênh (chưa xác minh).')} />}
      {dialog?.kind === 'edit' && <DestinationForm destination={dialog.d} onDone={(c) => done(c, 'Đã lưu thay đổi.')} />}
      {dialog?.kind === 'verify' && <VerifyDestinationDialog destination={dialog.d} onDone={(c) => done(c, 'Đã ghi nhận xác minh.')} />}
      {dialog?.kind === 'revoke' && (
        <ReasonDialog
          title={`Thu hồi quyền đăng: ${dialog.d.name}`}
          message={
            <>
              Nhóm sẽ bị khóa đăng và <strong>mọi bài đang chờ</strong> (nháp, chờ duyệt, đã lên lịch, chờ đăng thủ công) của
              nhóm sẽ bị hủy. Không hoàn tác được.
            </>
          }
          confirmLabel="Thu hồi"
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => {
            const res = await api.revokeDestination(dialog.d.id, dialog.d.version, reason);
            done(true, `Đã thu hồi quyền đăng. Đã hủy ${res.cancelled_posts} bài đang chờ.`);
          }}
        />
      )}
    </>
  );
}
