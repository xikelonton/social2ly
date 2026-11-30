import { Badge } from './ui';
import { FIELD_LABELS, IMPORT_ACTION_LABELS, label, VOUCHER_STATUS_LABELS } from '../lib/labels';
import type { CsvPreviewRow, CsvSummary } from '../types/api';

export function CsvSummaryBar({ summary }: { summary: CsvSummary }) {
  return (
    <dl className="stat-inline" aria-label="Tóm tắt">
      <div>
        <dt>Tổng dòng</dt>
        <dd>{summary.total}</dd>
      </div>
      <div>
        <dt>Hợp lệ</dt>
        <dd>{summary.valid}</dd>
      </div>
      <div className={summary.invalid > 0 ? 'stat-bad' : undefined}>
        <dt>Lỗi</dt>
        <dd>{summary.invalid}</dd>
      </div>
      <div>
        <dt>Tạo mới</dt>
        <dd>{summary.create}</dd>
      </div>
      <div>
        <dt>Cập nhật</dt>
        <dd>{summary.update}</dd>
      </div>
      <div>
        <dt>Không đổi</dt>
        <dd>{summary.unchanged}</dd>
      </div>
    </dl>
  );
}

export function CsvPreviewTable({ rows }: { rows: CsvPreviewRow[] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">Dòng</th>
            <th scope="col">external_id</th>
            <th scope="col">Tiêu đề</th>
            <th scope="col">Hành động</th>
            <th scope="col">Trạng thái sau import</th>
            <th scope="col">Lỗi</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.line} className={r.errors.length ? 'row-error' : undefined}>
              <td>{r.line}</td>
              <td>{r.external_id ?? '—'}</td>
              <td>{r.title || '—'}</td>
              <td>
                {r.errors.length ? (
                  <Badge tone="badge-red">Lỗi</Badge>
                ) : (
                  <Badge tone={r.action === 'unchanged' ? 'badge-gray' : 'badge-blue'}>{label(IMPORT_ACTION_LABELS, r.action)}</Badge>
                )}
              </td>
              <td>{r.status_after ? label(VOUCHER_STATUS_LABELS, r.status_after) : '—'}</td>
              <td>
                {r.errors.length > 0 && (
                  <ul className="row-errors">
                    {r.errors.map((e, i) => (
                      <li key={`${e.field}-${e.code}-${i}`}>
                        <strong>{FIELD_LABELS[e.field] ?? e.field}:</strong> {e.message}
                      </li>
                    ))}
                  </ul>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
