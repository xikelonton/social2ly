import { describe, expect, it } from 'vitest';
import { formatVN, isoToLocalInput, localInputToIso, parseApiDate, relativeToNow, toVnIso } from './datetime';

describe('localInputToIso (datetime-local → API, Asia/Ho_Chi_Minh)', () => {
  it('appends +07:00 and seconds', () => {
    expect(localInputToIso('2026-12-01T23:59')).toBe('2026-12-01T23:59:00+07:00');
    expect(localInputToIso('2026-12-01T08:05:30')).toBe('2026-12-01T08:05:30+07:00');
  });

  it('returns null for empty input and rejects garbage', () => {
    expect(localInputToIso('')).toBeNull();
    expect(localInputToIso(null)).toBeNull();
    expect(() => localInputToIso('01/12/2026')).toThrow();
  });

  it('produces the same instant as the Vietnam wall-clock time', () => {
    const iso = localInputToIso('2026-12-01T07:00')!;
    expect(new Date(iso).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('API UTC → Vietnam display', () => {
  it('isoToLocalInput converts UTC to Vietnam wall-clock, crossing midnight', () => {
    expect(isoToLocalInput('2026-12-01T16:59:00Z')).toBe('2026-12-01T23:59');
    expect(isoToLocalInput('2026-12-01T17:30:00+00:00')).toBe('2026-12-02T00:30');
    expect(isoToLocalInput(null)).toBe('');
  });

  it('round-trips input → API → input', () => {
    const local = '2027-01-01T00:15';
    expect(isoToLocalInput(localInputToIso(local))).toBe(local);
  });

  it('formatVN renders dd/MM/yyyy HH:mm in +07:00', () => {
    expect(formatVN('2026-12-31T17:00:00Z')).toBe('01/01/2027 00:00');
    expect(formatVN('2026-12-31T17:00:05Z', true)).toBe('01/01/2027 00:00:05');
    expect(formatVN(null)).toBe('—');
    expect(formatVN('not a date')).toBe('—');
  });

  it('treats naive API datetimes as UTC', () => {
    expect(parseApiDate('2026-12-01T00:00:00')?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('toVnIso renders an instant with +07:00', () => {
    expect(toVnIso(new Date('2026-12-01T00:00:00Z'))).toBe('2026-12-01T07:00:00+07:00');
  });

  it('relativeToNow', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    expect(relativeToNow('2026-12-01T05:30:00Z', now)).toBe('còn 5 giờ');
    expect(relativeToNow('2026-11-30T00:00:00Z', now)).toBe('đã hết hạn');
  });
});
