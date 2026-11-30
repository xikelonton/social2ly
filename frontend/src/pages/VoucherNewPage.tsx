import { useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, newIdempotencyKey } from '../api/endpoints';
import { buildCreate, VoucherForm } from '../components/VoucherForm';
import { ErrorBox, Loading, PageHeader } from '../components/ui';
import { useAsync } from '../lib/useAsync';

export function VoucherNewPage() {
  const navigate = useNavigate();
  const refs = useAsync(() => Promise.all([api.allWebsites(), api.allBrands()]), []);
  // One key per form instance: a double submit / retry returns the first result instead of a duplicate.
  const key = useRef(newIdempotencyKey());

  return (
    <>
      <PageHeader title="Thêm voucher">
        <p>
          <Link to="/vouchers">‹ Danh sách voucher</Link>
        </p>
      </PageHeader>
      {refs.loading && <Loading />}
      <ErrorBox error={refs.error} onRetry={refs.reload} />
      {refs.data && (
        <VoucherForm
          websites={refs.data[0]}
          brands={refs.data[1]}
          submitLabel="Tạo voucher"
          onCancel={() => navigate('/vouchers')}
          onSubmit={async (_initial, f) => {
            const v = await api.createVoucher(buildCreate(f), key.current);
            navigate(`/vouchers/${v.id}`, { replace: true });
          }}
        />
      )}
    </>
  );
}
