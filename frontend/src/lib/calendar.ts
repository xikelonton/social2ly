/** Week helpers for the calendar (Monday-Sunday in Asia/Ho_Chi_Minh, fixed +07:00). */
import { parseApiDate, toVnIso } from './datetime';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** "YYYY-MM-DD" of the Vietnam calendar day containing the instant. */
export function vnDayKey(d: Date): string {
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
}

/** Instant of Monday 00:00 (Vietnam time) of the week containing `d`. */
export function vnWeekStart(d: Date): Date {
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  const dow = (v.getUTCDay() + 6) % 7; // Monday = 0
  const mondayMidnightAsUtc = Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()) - dow * DAY_MS;
  return new Date(mondayMidnightAsUtc - VN_OFFSET_MS);
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY_MS);
}

/** The 7 day keys of the week starting at `weekStart` (a vnWeekStart instant). */
export function weekDayKeys(weekStart: Date): string[] {
  return Array.from({ length: 7 }, (_, i) => vnDayKey(addDays(weekStart, i)));
}

/** start/end query params (+07:00) for the week: [Monday 00:00, next Monday 00:00). */
export function weekRange(weekStart: Date): { start: string; end: string } {
  return { start: toVnIso(weekStart), end: toVnIso(addDays(weekStart, 7)) };
}

/** Group items by the Vietnam day of `scheduled_at` for the given week; items outside the week are dropped. */
export function groupByVnDay<T extends { scheduled_at: string | null }>(items: T[], weekStart: Date): Map<string, T[]> {
  const out = new Map<string, T[]>(weekDayKeys(weekStart).map((k) => [k, []]));
  for (const it of items) {
    const d = parseApiDate(it.scheduled_at);
    if (!d) continue;
    out.get(vnDayKey(d))?.push(it);
  }
  for (const list of out.values()) {
    list.sort((a, b) => (parseApiDate(a.scheduled_at)?.getTime() ?? 0) - (parseApiDate(b.scheduled_at)?.getTime() ?? 0));
  }
  return out;
}

const WEEKDAYS = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

/** "Thứ 2 01/12" for the day key at index i of the week. */
export function dayHeading(key: string, index: number): string {
  const [, m, d] = key.split('-');
  return `${WEEKDAYS[index] ?? ''} ${d}/${m}`;
}

/** "HH:mm" in Vietnam time. */
export function vnTime(iso: string | null): string {
  const d = parseApiDate(iso);
  if (!d) return '—';
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  return `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
}
