import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { PostsTable } from '../components/PostsTable';
import { Empty, ErrorBox, Loading, PageHeader, Pagination } from '../components/ui';
import { label, POST_STATUS_LABELS } from '../lib/labels';
import { useAsync } from '../lib/useAsync';
import { POST_STATUSES } from '../types/api';

const PAGE_SIZE = 25;

export function PostsPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const campaign_id = params.get('campaign_id') ?? '';
  const destination_id = params.get('destination_id') ?? '';
  const website_id = params.get('website_id') ?? '';
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const [qInput, setQInput] = useState(q);
  useEffect(() => setQInput(q), [q]);

  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allDestinations(), api.allCampaigns()]), []);
  const list = useAsync(
    () => api.posts({ status, campaign_id, destination_id, website_id, q, page, page_size: PAGE_SIZE, with_guard: true }),
    [status, campaign_id, destination_id, website_id, q, page],
  );
  const [websites, dests, campaigns] = refs.data ?? [[], [], []];
  const siteById = new Map(websites.map((w) => [w.id, w]));
  const destById = new Map(dests.map((d) => [d.id, d]));

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next);
  };
  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    update({ q: qInput.trim() });
  };

  const data = list.data;
  return (
    <>
      <PageHeader title="Content/Media — Bài đăng">
        <p className="muted">Bài được sinh từ chiến dịch. Mọi sửa nội dung sau khi duyệt sẽ đưa bài về Nháp.</p>
      </PageHeader>
      <form className="filters" role="search" onSubmit={onSearch}>
        <div className="field">
          <label htmlFor="pf-status">Trạng thái</label>
          <select id="pf-status" value={status} onChange={(e) => update({ status: e.target.value })}>
            <option value="">Tất cả</option>
            {POST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(POST_STATUS_LABELS, s)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pf-campaign">Chiến dịch</label>
          <select id="pf-campaign" value={campaign_id} onChange={(e) => update({ campaign_id: e.target.value })}>
            <option value="">Tất cả</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pf-dest">Nhóm/kênh</label>
          <select id="pf-dest" value={destination_id} onChange={(e) => update({ destination_id: e.target.value })}>
            <option value="">Tất cả</option>
            {dests.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pf-site">Website</label>
          <select id="pf-site" value={website_id} onChange={(e) => update({ website_id: e.target.value })}>
            <option value="">Tất cả</option>
            {websites.map((w) => (
              <option key={w.id} value={w.id}>
                {w.domain}
              </option>
            ))}
          </select>
        </div>
        <div className="field field-grow">
          <label htmlFor="pf-q">Tìm</label>
          <input id="pf-q" type="search" value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Nội dung, tiêu đề" maxLength={100} />
        </div>
        <button type="submit" className="btn">
          Lọc
        </button>
        {(status || campaign_id || destination_id || website_id || q) && (
          <button type="button" className="btn btn-link" onClick={() => setParams(new URLSearchParams())}>
            Xóa lọc
          </button>
        )}
      </form>
      <ErrorBox error={refs.error} onRetry={refs.reload} />
      {list.loading && !data && <Loading />}
      <ErrorBox error={list.error} onRetry={list.reload} />
      {data && data.items.length === 0 && <Empty>Không có bài phù hợp bộ lọc.</Empty>}
      {data && data.items.length > 0 && (
        <>
          <PostsTable posts={data.items} destById={destById} siteById={siteById} loading={list.loading} />
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => update({ page: String(p) })} />
        </>
      )}
    </>
  );
}
