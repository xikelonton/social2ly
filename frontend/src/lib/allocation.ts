/** Campaign allocation: per-website % inputs <-> allocation_json {website_id: weight 0-100}. */
import type { Allocation } from '../types/api';

export type AllocationInputs = Record<string, string>;

/**
 * Convert % inputs (keyed by website id) into allocation_json. Blank inputs are dropped; values must be
 * integers 0-100 (the backend schema is dict[str, int]). Throws a Vietnamese message on invalid input.
 */
export function inputsToAllocation(inputs: AllocationInputs): Allocation {
  const out: Allocation = {};
  for (const [id, raw] of Object.entries(inputs)) {
    const t = raw.trim();
    if (t === '') continue;
    if (!/^\d+$/.test(id)) throw new Error(`Website không hợp lệ: ${id}`);
    if (!/^\d+$/.test(t)) throw new Error('Tỉ lệ phân bổ phải là số nguyên 0-100 (%)');
    const n = Number(t);
    if (n < 0 || n > 100) throw new Error('Tỉ lệ phân bổ phải là số nguyên 0-100 (%)');
    out[id] = n;
  }
  return out;
}

export function allocationToInputs(allocation: Record<string, unknown> | null | undefined): AllocationInputs {
  const out: AllocationInputs = {};
  for (const [id, v] of Object.entries(allocation ?? {})) {
    if (typeof v === 'number' || typeof v === 'string') out[id] = String(v);
  }
  return out;
}

export function allocationTotal(inputs: AllocationInputs): number {
  return Object.values(inputs).reduce((sum, v) => sum + (Number(v.trim() || '0') || 0), 0);
}
