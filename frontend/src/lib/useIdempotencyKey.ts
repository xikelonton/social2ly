import { useCallback, useRef } from 'react';
import { newIdempotencyKey } from '../api/endpoints';

/**
 * Returns keyFor(payload): the same Idempotency-Key while the payload is unchanged (so a retry after a network
 * error replays instead of duplicating), and a fresh key as soon as the payload differs (the server rejects a
 * reused key with a different body).
 */
export function useIdempotencyKey(): (payload: unknown) => string {
  const last = useRef<{ key: string; body: string } | null>(null);
  return useCallback((payload: unknown) => {
    const body = JSON.stringify(payload);
    if (!last.current || last.current.body !== body) last.current = { key: newIdempotencyKey(), body };
    return last.current.key;
  }, []);
}
