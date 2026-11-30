import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { Empty, ErrorBox, Loading, PageHeader, Pagination } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { useAsync } from '../lib/useAsync';

const PAGE_SIZE = 50;
const OBJECT_TYPES = ['', 'user', 'website', 'brand', 'voucher', 'system'];

export function AuditPage() {
  const [params, setParams] = useSearchParams();
  const object_type = params.get('object_type') ?? '';
  const action = params.get('action') ?? '';
  const object_id = params.get('object_id') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const [form, setForm] = useState({ object_type, action, object_id });
  useEffect(() => setForm({ object_type, action, object_id }), [object_type, action, object_id]);

  const { data, error, loading, reload } = useAsync(
    () => api.audit({ object_type, action, object_id, page, page_size: PAGE_SIZE }),
    [object_type, action, object_id, page],
  );

  const apply = (e: FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(form)) if (v.trim()) next.set(k, v.trim());
    setParams(next);
  };
  const goPage = (p: number) => {
    const next = new URLSearchParams(params);
    next.set('page', String(p));
    setParams(next);
  };

  return (
    <>
      <PageHeader title="Audit log" />
      <form className="filters" role="search" onSubmit={apply}>
        <div className="field">
          <label htmlFor="a-type">Đối tượng</label>
          <select id="a-type" value={form.object_type} onChange={(e) => setForm({ ...form, object_type: e.target.value })}>
            {OBJECT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t || 'Tất cả'}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="a-id">ID đối tượng</label>
          <input id="a-id" value={form.object_id} onChange={(e) => setForm({ ...form, object_id: e.target.value })} maxLength={64} />
        </div>
        <div className="field field-grow">
          <label htmlFor="a-action">Hành động (tiền tố)</label>
          <input
            id="a-action"
            value={form.action}
            onChange={(e) => setForm({ ...form, action: e.target.value })}
            placeholder="vd. voucher. hoặc website.sync"
            maxLength={64}
          />
        </div>
        <button type="submit" className="btn">
          Lọc
        </button>
      </form>
      {loading && !data && <Loading />}
      <ErrorBox error={error} onRetry={reload} />
      {data && data.items.length === 0 && <Empty>Không có bản ghi audit phù hợp.</Empty>}
      {data && data.items.length > 0 && (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Thời gian</th>
                  <th scope="col">Người thực hiện</th>
                  <th scope="col">Hành động</th>
                  <th scope="col">Đối tượng</th>
                  <th scope="col">Lý do</th>
                  <th scope="col">Chi tiết</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => (
                  <tr key={a.id}>
                    <td className="nowrap">{formatVN(a.occurred_at, true)}</td>
                    <td>{a.actor_id ? `#${a.actor_id}` : 'hệ thống'}</td>
                    <td className="mono small">{a.action}</td>
                    <td>
                      {a.object_type}
                      {a.object_id && <span className="muted"> #{a.object_id}</span>}
                    </td>
                    <td>{a.reason ?? ''}</td>
                    <td>
                      {a.sanitized_diff && Object.keys(a.sanitized_diff).length > 0 && (
                        <details className="snapshot">
                          <summary>Thay đổi</summary>
                          <pre>{JSON.stringify(a.sanitized_diff, null, 2)}</pre>
                        </details>
                      )}
                      {a.request_id && <small className="request-id">req {a.request_id}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={goPage} />
        </>
      )}
    </>
  );
}
