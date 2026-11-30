export function formatMoney(amount: string | number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount} ${currency}`;
  return `${n.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ${currency}`;
}

export function displayValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Shown for KPIs the backend reports as null (no data source). Never replaced by an estimate. */
export const NA = 'N/A';

/** VND amount (Decimal string or number), e.g. "1.500.000 VND"; null → N/A. */
export function formatVnd(amount: string | number | null | undefined): string {
  if (amount === null || amount === undefined || amount === '') return NA;
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount} VND`;
  return `${n.toLocaleString('vi-VN', { maximumFractionDigits: 0 })} VND`;
}

/** Ratio (0.1234) → "12,34%"; null → N/A. */
export function formatPercent(ratio: number | null | undefined, digits = 2): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return NA;
  return `${(ratio * 100).toLocaleString('vi-VN', { maximumFractionDigits: digits })}%`;
}

/** Integer count; null → N/A. */
export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return NA;
  return n.toLocaleString('vi-VN');
}

/**
 * Exact permalink pattern for a destination (used as placeholder/hint when recording a manual/reconciled post):
 * group → https://www.facebook.com/groups/<external_id>/posts/<id>, page → https://www.facebook.com/<external_id>/posts/<id>,
 * telegram → https://t.me/<external_id>/<id>. Falls back to a generic group pattern.
 */
export function permalinkHint(channel: string | null | undefined, externalId: string | null | undefined): string {
  const ext = externalId?.trim() || '<id>';
  switch (channel) {
    case 'facebook_page':
      return `https://www.facebook.com/${ext}/posts/<id>`;
    case 'telegram_channel':
      return `https://t.me/${ext}/<id>`;
    case 'facebook_group':
      return `https://www.facebook.com/groups/${ext}/posts/<id>`;
    default:
      return 'https://www.facebook.com/groups/<id>/posts/<id>';
  }
}
