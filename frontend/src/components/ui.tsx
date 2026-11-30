import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ApiError } from '../api/client';
import { eligibilityLabel, label, reasonLabel, VOUCHER_STATUS_LABELS, FIELD_LABELS } from '../lib/labels';

/* ---------- loading / empty / error ---------- */

export function Loading({ text = 'Đang tải…' }: { text?: string }) {
  return (
    <div className="state state-loading" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      {text}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="state state-empty">{children}</div>;
}

function detailLines(details: unknown): string[] {
  if (details === null || details === undefined) return [];
  if (Array.isArray(details)) {
    return details.map((d) => {
      if (typeof d === 'string') return d;
      if (typeof d === 'object' && d !== null) {
        const r = d as Record<string, unknown>;
        let field = '';
        if (typeof r.field === 'string') field = r.field;
        else if (Array.isArray(r.loc)) field = r.loc.filter((x) => x !== 'body' && x !== 'query').join('.');
        const msg = (r.message ?? r.msg ?? r.code ?? JSON.stringify(r)) as string;
        return field ? `${FIELD_LABELS[field] ?? field}: ${msg}` : String(msg);
      }
      return String(d);
    });
  }
  if (typeof details === 'object') {
    return Object.entries(details as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0))
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
  }
  return [String(details)];
}

/** 409 guard_failed details: [{code, message}] → Vietnamese labels (local mirror first, server message second). */
function guardLines(details: unknown): string[] {
  if (!Array.isArray(details)) return detailLines(details);
  return details.map((d) => {
    if (typeof d === 'string') return reasonLabel(d);
    if (typeof d === 'object' && d !== null) {
      const r = d as Record<string, unknown>;
      const code = typeof r.code === 'string' ? r.code : '';
      const known = code ? reasonLabel(code) : '';
      if (known && known !== code) return known;
      if (typeof r.message === 'string') return r.message;
      return code || JSON.stringify(r);
    }
    return String(d);
  });
}

export function ErrorBox({ error, onRetry, title }: { error: unknown; onRetry?: () => void; title?: string }) {
  if (!error) return null;
  const apiErr = error instanceof ApiError ? error : null;
  const message = apiErr ? apiErr.message : error instanceof Error ? error.message : String(error);
  const guardFailed = apiErr?.code === 'guard_failed';
  const contentInvalid = apiErr?.code === 'content_invalid';
  const lines = apiErr ? (guardFailed ? guardLines(apiErr.details) : detailLines(apiErr.details)) : [];
  const conflict = apiErr?.code === 'version_conflict';
  const forbidden = apiErr?.status === 403;
  const unsafeRetry = apiErr?.code === 'unsafe_retry';
  const providerUnavailable = apiErr?.code === 'provider_unavailable';
  return (
    <div className="alert alert-error" role="alert">
      {title && <strong className="alert-title">{title}</strong>}
      <div>{message}</div>
      {conflict && <div className="hint">Dữ liệu đã được người khác thay đổi. Hãy tải lại để lấy phiên bản mới nhất rồi sửa lại.</div>}
      {forbidden && <div className="hint">Tài khoản của bạn không có quyền cho thao tác này.</div>}
      {unsafeRetry && (
        <div className="hint">
          Lần đăng trước có thể đã lên kênh hoặc bị lỗi nội dung, nên hệ thống không cho thử lại. Kiểm tra trên kênh; nếu cần,
          sửa nội dung hoặc tạo bài mới.
        </div>
      )}
      {providerUnavailable && (
        <div className="hint">
          Máy chủ đang tắt kết nối tới nhà cung cấp (PUBLISH_MODE=off) — không gọi được Facebook/Telegram. Liên hệ quản trị
          hệ thống để bật chế độ mock/live.
        </div>
      )}
      {guardFailed && lines.length > 0 && <div className="hint">Lý do bị chặn:</div>}
      {contentInvalid && <div className="hint">Nội dung không qua kiểm tra, hãy sửa các lỗi sau:</div>}
      {lines.length > 0 && (
        <ul className={guardFailed ? 'error-details guard-reasons' : 'error-details'} aria-label={guardFailed ? 'Lý do bị chặn' : undefined}>
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      <div className="alert-footer">
        {onRetry && (
          <button type="button" className="btn btn-small" onClick={onRetry}>
            {conflict ? 'Tải lại' : 'Thử lại'}
          </button>
        )}
        {apiErr?.requestId && <small className="request-id">Mã yêu cầu: {apiErr.requestId}</small>}
      </div>
    </div>
  );
}

/* ---------- badges ---------- */

const STATUS_CLASS: Record<string, string> = {
  verified: 'badge-green',
  unverified: 'badge-gray',
  pending_review: 'badge-amber',
  expired: 'badge-dark',
  revoked: 'badge-red',
  succeeded: 'badge-green',
  failed: 'badge-red',
  running: 'badge-blue',
  queued: 'badge-gray',
};

export function Badge({ tone = 'badge-gray', children, title }: { tone?: string; children: ReactNode; title?: string }) {
  return (
    <span className={`badge ${tone}`} title={title}>
      {children}
    </span>
  );
}

export function StatusBadge({ status, labels = VOUCHER_STATUS_LABELS }: { status: string | null; labels?: Record<string, string> }) {
  if (!status) return <span className="muted">—</span>;
  return <Badge tone={STATUS_CLASS[status] ?? 'badge-gray'}>{label(labels, status)}</Badge>;
}

export function EligibilityList({ reasons, compact = false }: { reasons: string[]; compact?: boolean }) {
  if (reasons.length === 0) {
    return <Badge tone="badge-green">Đủ điều kiện</Badge>;
  }
  return (
    <ul className={compact ? 'reasons reasons-compact' : 'reasons'} aria-label="Lý do chưa đủ điều kiện">
      {reasons.map((r) => (
        <li key={r} title={r}>
          {eligibilityLabel(r)}
        </li>
      ))}
    </ul>
  );
}

/* ---------- pagination ---------- */

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav className="pagination" aria-label="Phân trang">
      <span className="muted">
        {from}–{to} / {total}
      </span>
      <button type="button" className="btn btn-small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ‹ Trước
      </button>
      <span aria-current="page">
        Trang {page}/{pages}
      </span>
      <button type="button" className="btn btn-small" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Sau ›
      </button>
    </nav>
  );
}

/* ---------- modal ---------- */

export function Modal({
  title,
  onClose,
  children,
  wide = false,
  drawer = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** Render as a side panel docked to the right edge. */
  drawer?: boolean;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('input, select, textarea, button:not(.modal-close)');
    (first ?? el)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === 'Tab' && el) {
        const focusables = Array.from(
          el.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'),
        );
        if (focusables.length === 0) return;
        const f = focusables[0]!;
        const l = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === f) {
          e.preventDefault();
          l.focus();
        } else if (!e.shiftKey && document.activeElement === l) {
          e.preventDefault();
          f.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, []);

  return (
    <div className={drawer ? 'modal-backdrop modal-backdrop-drawer' : 'modal-backdrop'} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={drawer ? 'modal modal-drawer' : wide ? 'modal modal-wide' : 'modal'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={ref}
        tabIndex={-1}
      >
        <div className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="modal-close" aria-label="Đóng" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Xác nhận',
  danger = false,
  busy = false,
  error,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  error?: unknown;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal title={title} onClose={onCancel}>
      <div className="confirm-message">{message}</div>
      <ErrorBox error={error} />
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Hủy
        </button>
        <button type="button" className={danger ? 'btn btn-danger' : 'btn btn-primary'} onClick={onConfirm} disabled={busy}>
          {busy ? 'Đang xử lý…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/* ---------- form field ---------- */

export function Field({
  label: text,
  htmlFor,
  error,
  hint,
  required,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={error ? 'field field-invalid' : 'field'}>
      <label htmlFor={htmlFor}>
        {text}
        {required && (
          <span className="required" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </label>
      {children}
      {hint && <div className="field-hint">{hint}</div>}
      {error && (
        <div className="field-error" id={`${htmlFor}-error`} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/** Safe external link (http/https only), opened in a new tab without opener/referrer. */
export function ExtLink({ href, children }: { href: string | null | undefined; children?: ReactNode }) {
  if (!href) return <span className="muted">—</span>;
  const ok = /^https?:\/\//i.test(href);
  if (!ok) return <span>{href}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="ext-link">
      {children ?? href}
    </a>
  );
}

export function PageHeader({ title, actions, children }: { title: string; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {children}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Forbidden() {
  return (
    <div className="alert alert-warn" role="alert">
      Bạn không có quyền truy cập mục này. Liên hệ quản trị viên nếu cần cấp quyền.
    </div>
  );
}
