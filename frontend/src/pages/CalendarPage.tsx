import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { PostStatusBadge } from '../components/content';
import { ScheduleDialog } from '../components/ScheduleDialog';
import { ErrorBox, Loading, PageHeader } from '../components/ui';
import { addDays, dayHeading, groupByVnDay, vnDayKey, vnTime, vnWeekStart, weekRange } from '../lib/calendar';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import type { CalendarItem } from '../types/api';

const RESCHEDULABLE = new Set(['APPROVED', 'SCHEDULED']);

/** `?week=YYYY-MM-DD` (any day of the week, Vietnam date) → Monday 00:00 VN; default = current week. */
export function parseWeekParam(v: string | null, now: Date = new Date()): Date {
  if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = new Date(`${v}T00:00:00+07:00`);
    if (!Number.isNaN(d.getTime())) return vnWeekStart(d);
  }
  return vnWeekStart(now);
}

export function CalendarPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const weekStart = parseWeekParam(params.get('week'));
  const weekKey = vnDayKey(weekStart);
  const destination_id = params.get('destination_id') ?? '';
  const website_id = params.get('website_id') ?? '';
  const range = weekRange(weekStart);
  const cal = useAsync(
    () => api.calendar({ ...range, destination_id, website_id }),
    [weekKey, destination_id, website_id],
  );
  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allDestinations()]), []);
  const [websites, dests] = refs.data ?? [[], []];
  const destById = new Map(dests.map((d) => [d.id, d]));
  const [moving, setMoving] = useState<CalendarItem | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const canSchedule = hasRole(user, 'editor');

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next);
  };
  const goWeek = (delta: number) => update({ week: vnDayKey(addDays(weekStart, delta * 7)) });

  const byDay = groupByVnDay(cal.data ?? [], weekStart);
  const todayKey = vnDayKey(new Date());
  const lastKey = vnDayKey(addDays(weekStart, 6));

  return (
    <>
      <PageHeader title="Calendar">
        <p className="muted">Tuần Thứ 2 – Chủ nhật, giờ Việt Nam. Đổi giờ sẽ được máy chủ kiểm tra lại (giới hạn nhóm, chống trùng, hạn voucher).</p>
      </PageHeader>
      {flash && (
        <div className="alert alert-success" role="status">
          {flash}
        </div>
      )}
      <div className="filters">
        <div className="week-nav" role="group" aria-label="Chọn tuần">
          <button type="button" className="btn" onClick={() => goWeek(-1)}>
            ‹ Tuần trước
          </button>
          <strong className="week-label">
            {weekKey.split('-').reverse().join('/')} – {lastKey.split('-').reverse().join('/')}
          </strong>
          <button type="button" className="btn" onClick={() => goWeek(1)}>
            Tuần sau ›
          </button>
          <button type="button" className="btn btn-link" onClick={() => update({ week: '' })}>
            Tuần này
          </button>
        </div>
        <div className="field">
          <label htmlFor="cal-dest">Nhóm/kênh</label>
          <select id="cal-dest" value={destination_id} onChange={(e) => update({ destination_id: e.target.value })}>
            <option value="">Tất cả</option>
            {dests.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="cal-site">Website</label>
          <select id="cal-site" value={website_id} onChange={(e) => update({ website_id: e.target.value })}>
            <option value="">Tất cả</option>
            {websites.map((w) => (
              <option key={w.id} value={w.id}>
                {w.domain}
              </option>
            ))}
          </select>
        </div>
      </div>
      <ErrorBox error={refs.error} onRetry={refs.reload} />
      <ErrorBox error={cal.error} onRetry={cal.reload} />
      {cal.loading && !cal.data && <Loading />}
      {cal.data && (
        <div className={cal.loading ? 'calendar-week is-loading' : 'calendar-week'} aria-busy={cal.loading}>
          {Array.from(byDay.entries()).map(([key, posts], i) => (
            <section
              key={key}
              className={key === todayKey ? 'cal-day is-today' : 'cal-day'}
              aria-label={dayHeading(key, i)}
              data-day={key}
            >
              <h2 className="cal-day-head">{dayHeading(key, i)}</h2>
              {posts.length === 0 && <p className="muted small cal-empty">Trống</p>}
              <ul className="cal-items">
                {posts.map((p) => (
                  <li key={p.id} className="cal-card">
                    <Link to={`/posts/${p.id}`} className="cal-card-link">
                      <span className="cal-time">{vnTime(p.scheduled_at)}</span>
                      <span className="cal-dest">{destById.get(p.destination_id)?.name ?? `#${p.destination_id}`}</span>
                    </Link>
                    <PostStatusBadge status={p.status} />
                    {canSchedule && RESCHEDULABLE.has(p.status) && (
                      <button type="button" className="btn btn-small btn-link" onClick={() => setMoving(p)}>
                        Đổi giờ
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {moving && (
        <ScheduleDialog
          post={moving}
          title="Đổi giờ đăng"
          destinationName={destById.get(moving.destination_id)?.name}
          onClose={() => setMoving(null)}
          onDone={() => {
            setMoving(null);
            setFlash('Đã đổi giờ đăng.');
            cal.reload();
          }}
        />
      )}
    </>
  );
}
