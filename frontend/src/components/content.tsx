/** Shared M2 UI pieces: post/destination badges, guard reason list, reason dialog, authenticated banner image. */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { fieldErrors } from '../api/client';
import { api } from '../api/endpoints';
import {
  CAMPAIGN_STATUS_LABELS,
  label,
  PERMISSION_STATUS_LABELS,
  POST_STATUS_LABELS,
  reasonLabel,
} from '../lib/labels';
import { Badge, ErrorBox, Field, Modal } from './ui';

const POST_TONE: Record<string, string> = {
  DRAFT: 'badge-gray',
  IN_REVIEW: 'badge-amber',
  APPROVED: 'badge-blue',
  SCHEDULED: 'badge-blue',
  PUBLISHING: 'badge-blue',
  PUBLISHED: 'badge-green',
  MANUAL_READY: 'badge-amber',
  MANUAL_REPORTED: 'badge-green',
  REJECTED: 'badge-red',
  CANCELLED: 'badge-dark',
  EXPIRED: 'badge-dark',
  FAILED: 'badge-red',
  UNKNOWN: 'badge-amber',
};

export function PostStatusBadge({ status }: { status: string }) {
  return (
    <Badge tone={POST_TONE[status] ?? 'badge-gray'} title={status}>
      {label(POST_STATUS_LABELS, status)}
    </Badge>
  );
}

const PERMISSION_TONE: Record<string, string> = {
  unverified: 'badge-amber',
  allowed: 'badge-green',
  denied: 'badge-red',
  revoked: 'badge-red',
};

export function PermissionBadge({ status }: { status: string }) {
  return <Badge tone={PERMISSION_TONE[status] ?? 'badge-gray'}>{label(PERMISSION_STATUS_LABELS, status)}</Badge>;
}

const CAMPAIGN_TONE: Record<string, string> = {
  draft: 'badge-gray',
  active: 'badge-green',
  paused: 'badge-amber',
  ended: 'badge-dark',
  cancelled: 'badge-red',
};

export function CampaignStatusBadge({ status }: { status: string }) {
  return <Badge tone={CAMPAIGN_TONE[status] ?? 'badge-gray'}>{label(CAMPAIGN_STATUS_LABELS, status)}</Badge>;
}

/** Guard reason codes rendered with Vietnamese labels. */
export function ReasonList({
  reasons,
  compact = false,
  okText,
  ariaLabel = 'Lý do bị chặn',
}: {
  reasons: string[];
  compact?: boolean;
  okText?: string;
  ariaLabel?: string;
}) {
  if (reasons.length === 0) return okText ? <Badge tone="badge-green">{okText}</Badge> : null;
  return (
    <ul className={compact ? 'reasons reasons-compact' : 'reasons'} aria-label={ariaLabel}>
      {reasons.map((r) => (
        <li key={r} title={r}>
          {reasonLabel(r)}
        </li>
      ))}
    </ul>
  );
}

/** Dialog asking for a mandatory reason (≥ 3 characters) before a destructive/state-changing action. */
export function ReasonDialog({
  title,
  message,
  confirmLabel,
  reasonLabel: fieldLabel = 'Lý do',
  danger = true,
  onSubmit,
  onClose,
}: {
  title: string;
  message?: ReactNode;
  confirmLabel: string;
  reasonLabel?: string;
  danger?: boolean;
  onSubmit: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const errs = fieldErrors(error);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(reason.trim());
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit}>
        {message && <div className="confirm-message">{message}</div>}
        <ErrorBox error={error} />
        <Field label={fieldLabel} htmlFor="reason-input" required error={errs.reason} hint="Tối thiểu 3 ký tự">
          <textarea
            id="reason-input"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            minLength={3}
            maxLength={1000}
          />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className={danger ? 'btn btn-danger' : 'btn btn-primary'} disabled={busy || reason.trim().length < 3}>
            {busy ? 'Đang xử lý…' : confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Banner preview: fetched with the bearer token (the file endpoint requires auth, so a plain <img src> would
 * not work), shown via a blob: URL that is revoked on unmount/change.
 */
export function BannerImage({ mediaId, alt, className }: { mediaId: number; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setError(null);
    api.mediaFile(mediaId).then(
      (blob) => {
        if (cancelled) return;
        if (typeof URL.createObjectURL !== 'function') return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      },
      (e: unknown) => {
        if (!cancelled) setError(e);
      },
    );
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [mediaId]);
  if (error) return <ErrorBox error={error} title="Không tải được banner" />;
  if (!url) return <div className="banner-placeholder muted small">Đang tải banner…</div>;
  return <img src={url} alt={alt} className={className ?? 'banner-img'} />;
}

/** Download an authenticated media file as banner-<id>.png. */
export async function downloadMedia(mediaId: number): Promise<void> {
  const blob = await api.mediaFile(mediaId);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `banner-${mediaId}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Lookup helpers for id → display name maps. */
export function nameOf<T extends { id: number }>(map: Map<number, T>, id: number | null | undefined, pick: (t: T) => string): string {
  if (id === null || id === undefined) return '—';
  const t = map.get(id);
  return t ? pick(t) : `#${id}`;
}
