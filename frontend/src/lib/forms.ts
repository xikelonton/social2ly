/** Keys whose value differs between the initial and current form state (shallow, string/boolean values). */
export function changedKeys<T extends object>(initial: T, current: T): (keyof T)[] {
  return (Object.keys(current) as (keyof T)[]).filter((k) => initial[k] !== current[k]);
}

/** Empty string → null, otherwise trimmed. */
export function blankToNull(v: string): string | null {
  const t = v.trim();
  return t === '' ? null : t;
}

/** Parse a JSON object textarea; throws a Vietnamese message on failure. */
export function parseJsonObject(text: string, fieldName: string): Record<string, unknown> {
  const t = text.trim();
  if (!t) return {};
  let v: unknown;
  try {
    v = JSON.parse(t);
  } catch {
    throw new Error(`${fieldName}: JSON không hợp lệ`);
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${fieldName}: phải là một object JSON`);
  return v as Record<string, unknown>;
}
