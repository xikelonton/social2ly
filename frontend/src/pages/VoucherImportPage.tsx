import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api/endpoints';
import { CsvPreviewTable, CsvSummaryBar } from '../components/CsvPreviewTable';
import { ErrorBox, Field, PageHeader } from '../components/ui';
import { CSV_COLUMNS, CSV_REQUIRED, csvTemplate, downloadText } from '../lib/csv';
import type { CsvCommitResult, CsvPreview } from '../types/api';

const MAX_BYTES = 2_000_000;

export function VoucherImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [result, setResult] = useState<CsvCommitResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<'preview' | 'commit' | null>(null);
  const keyRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setPreview(null);
    setResult(null);
    setError(null);
    keyRef.current = null;
  };

  const onPreview = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    reset();
    if (file.size > MAX_BYTES) {
      setError(new Error('File CSV vượt quá 2MB'));
      return;
    }
    setBusy('preview');
    try {
      const p = await api.importPreview(file);
      setPreview(p);
      // New key per successful preview: re-clicking "Import" (or a retry after a network error) replays safely.
      keyRef.current = newIdempotencyKey();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const onCommit = async () => {
    if (!file || !preview || !keyRef.current) return;
    setBusy('commit');
    setError(null);
    try {
      setResult(await api.importCommit(file, keyRef.current));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const hasErrors = !!preview && preview.summary.invalid > 0;
  const nothingToDo = !!preview && preview.summary.create + preview.summary.update === 0;

  return (
    <>
      <PageHeader
        title="Nhập voucher từ CSV"
        actions={
          <button type="button" className="btn" onClick={() => downloadText('voucher-import-template.csv', csvTemplate())}>
            Tải file mẫu CSV
          </button>
        }
      >
        <p>
          <Link to="/vouchers">‹ Danh sách voucher</Link>
        </p>
      </PageHeader>
      <section className="card">
        <p className="small">
          File UTF-8, tối đa 2MB / 2000 dòng. Cột: <code>{CSV_COLUMNS.join(', ')}</code>. Bắt buộc:{' '}
          <code>{CSV_REQUIRED.join(', ')}</code>. Thời gian phải có múi giờ, ví dụ <code>2026-12-31T23:59:00+07:00</code>.
          Import là tất cả-hoặc-không: chỉ thực hiện khi không còn dòng lỗi. Voucher import luôn ở trạng thái chưa xác minh.
        </p>
        <form onSubmit={onPreview} className="filters">
          <Field label="File CSV" htmlFor="csv-file" required>
            <input
              id="csv-file"
              ref={inputRef}
              type="file"
              accept=".csv,text/csv"
              aria-required="true"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                reset();
              }}
            />
          </Field>
          <button type="submit" className="btn btn-primary" disabled={!file || busy !== null}>
            {busy === 'preview' ? 'Đang kiểm tra…' : 'Xem trước'}
          </button>
        </form>
      </section>

      <ErrorBox error={error} title="Không xử lý được file" />

      {result && (
        <div className="alert alert-success" role="status">
          Đã import xong: tạo mới {result.created_ids.length}, cập nhật {result.updated_ids.length} voucher.{' '}
          <Link to="/vouchers">Xem danh sách</Link>
        </div>
      )}

      {preview && !result && (
        <section className="card" aria-labelledby="preview-title">
          <h2 id="preview-title">Xem trước</h2>
          <CsvSummaryBar summary={preview.summary} />
          {hasErrors && (
            <div className="alert alert-error" role="alert">
              Còn {preview.summary.invalid} dòng lỗi. Sửa file rồi xem trước lại — không thể import khi còn lỗi.
            </div>
          )}
          {preview.rows.length === 0 ? (
            <p className="muted">File không có dòng dữ liệu nào.</p>
          ) : (
            <CsvPreviewTable rows={preview.rows} />
          )}
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void onCommit()}
              disabled={hasErrors || nothingToDo || busy !== null}
              title={hasErrors ? 'Còn dòng lỗi' : nothingToDo ? 'Không có thay đổi để import' : undefined}
            >
              {busy === 'commit' ? 'Đang import…' : 'Import'}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
