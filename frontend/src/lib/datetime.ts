/**
 * Datetime helpers. The UI works in Asia/Ho_Chi_Minh (UTC+07:00, no DST since 1975), the API stores UTC
 * and requires an explicit offset on input. A fixed offset keeps the conversion deterministic and
 * independent of the browser's own timezone.
 */
export const VN_TZ = 'Asia/Ho_Chi_Minh';
export const VN_OFFSET = '+07:00';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Parse an API datetime; naive strings are treated as UTC. Returns null for empty/invalid. */
export function parseApiDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const hasOffset = /([zZ]|[+-]\d{2}:?\d{2})$/.test(iso);
  const d = new Date(hasOffset ? iso : `${iso}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Convert an `<input type="datetime-local">` value (interpreted as Vietnam time) to an ISO string with
 * an explicit +07:00 offset, e.g. "2026-12-01T23:59" → "2026-12-01T23:59:00+07:00". Empty → null.
 */
export function localInputToIso(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = LOCAL_RE.exec(value.trim());
  if (!m) throw new Error(`Thời gian không hợp lệ: ${value}`);
  const [, y, mo, d, h, mi, s] = m;
  return `${y}-${mo}-${d}T${h}:${mi}:${s ?? '00'}${VN_OFFSET}`;
}

/** Convert an API datetime to the "YYYY-MM-DDTHH:mm" value for a datetime-local input in Vietnam time. */
export function isoToLocalInput(iso: string | null | undefined): string {
  const d = parseApiDate(iso);
  if (!d) return '';
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}T${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
}

/** Display an API datetime as "dd/MM/yyyy HH:mm" in Vietnam time; "—" when empty. */
export function formatVN(iso: string | null | undefined, withSeconds = false): string {
  const d = parseApiDate(iso);
  if (!d) return '—';
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  const base = `${pad(v.getUTCDate())}/${pad(v.getUTCMonth() + 1)}/${v.getUTCFullYear()} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
  return withSeconds ? `${base}:${pad(v.getUTCSeconds())}` : base;
}

/** ISO string with +07:00 offset for an absolute instant (used for query params like expires_before). */
export function toVnIso(date: Date): string {
  const v = new Date(date.getTime() + VN_OFFSET_MS);
  return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}T${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}${VN_OFFSET}`;
}

/** Human "còn X giờ" / "đã hết hạn" relative to now. */
export function relativeToNow(iso: string | null | undefined, now: Date = new Date()): string {
  const d = parseApiDate(iso);
  if (!d) return '';
  const diffMin = Math.round((d.getTime() - now.getTime()) / 60000);
  if (diffMin <= 0) return 'đã hết hạn';
  if (diffMin < 60) return `còn ${diffMin} phút`;
  const h = Math.floor(diffMin / 60);
  if (h < 48) return `còn ${h} giờ`;
  return `còn ${Math.floor(h / 24)} ngày`;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Today's calendar date in Vietnam as "YYYY-MM-DD" (for `<input type="date">`). */
export function vnToday(now: Date = new Date()): string {
  const v = new Date(now.getTime() + VN_OFFSET_MS);
  return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
}

/** Add whole days to a "YYYY-MM-DD" date (calendar arithmetic, no timezone involved). */
export function addDays(date: string, days: number): string {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Ngày không hợp lệ: ${date}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Whole days from `a` to `b` ("YYYY-MM-DD"). */
export function daysBetween(a: string, b: string): number {
  const pa = DATE_RE.exec(a);
  const pb = DATE_RE.exec(b);
  if (!pa || !pb) throw new Error('Ngày không hợp lệ');
  const ta = Date.UTC(Number(pa[1]), Number(pa[2]) - 1, Number(pa[3]));
  const tb = Date.UTC(Number(pb[1]), Number(pb[2]) - 1, Number(pb[3]));
  return Math.round((tb - ta) / 86_400_000);
}

/**
 * Inclusive VN date range → half-open ISO range with +07:00, e.g. ("2026-11-01", "2026-11-30") →
 * {start: "2026-11-01T00:00:00+07:00", end: "2026-12-01T00:00:00+07:00"}.
 */
export function vnDateRangeToIso(from: string, to: string): { start: string; end: string } {
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw new Error('Ngày không hợp lệ');
  return { start: `${from}T00:00:00${VN_OFFSET}`, end: `${addDays(to, 1)}T00:00:00${VN_OFFSET}` };
}

/** "YYYY-MM-DD" → "dd/MM/yyyy" (display only). */
export function vnDateLabel(date: string): string {
  const m = DATE_RE.exec(date);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : date;
}
