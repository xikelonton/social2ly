import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/endpoints';

export const NOTIFICATION_POLL_MS = 60_000;
const CHANGED_EVENT = 'app:notifications-changed';

/** Ask every mounted counter to refresh now (e.g. after acknowledging a notification). */
export function notifyNotificationsChanged(): void {
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

function isVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

/**
 * Unacknowledged notification count (GET /notifications?unacked=true&page_size=1 → total). Polls every 60 s while the
 * tab is visible, refreshes when the tab becomes visible again. Errors keep the last known value (the bell is not
 * worth an error banner).
 */
export function useUnackedCount(intervalMs: number = NOTIFICATION_POLL_MS): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const n = await api.unackedNotificationCount();
        if (!cancelled) setCount(n);
      } catch {
        // keep the previous value
      }
    };
    const start = () => {
      if (timer === undefined) timer = window.setInterval(() => void load(), intervalMs);
    };
    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    };
    const onVisibility = () => {
      if (isVisible()) {
        void load();
        start();
      } else {
        stop();
      }
    };
    const onChanged = () => void load();
    if (isVisible()) {
      void load();
      start();
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(CHANGED_EVENT, onChanged);
    return () => {
      cancelled = true;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(CHANGED_EVENT, onChanged);
    };
  }, [intervalMs]);
  return count;
}

export function NotificationBell({ intervalMs }: { intervalMs?: number }) {
  const count = useUnackedCount(intervalMs);
  const n = count ?? 0;
  const text = n > 0 ? `Thông báo: ${n} chưa xem` : 'Thông báo';
  return (
    <Link to="/notifications" className="notif-bell" aria-label={text} title={text}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
        <path
          fill="currentColor"
          d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3a1.5 1.5 0 0 0-3 0v1.16A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"
        />
      </svg>
      <span>Thông báo</span>
      {n > 0 && (
        <span className="notif-count" data-testid="notif-count">
          {n > 99 ? '99+' : n}
        </span>
      )}
    </Link>
  );
}
