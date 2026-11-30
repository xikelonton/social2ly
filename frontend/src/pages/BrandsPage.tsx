import { useState, type FormEvent } from 'react';
import { fieldErrors } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { Empty, ErrorBox, Field, Loading, Modal, PageHeader, Pagination } from '../components/ui';
import { blankToNull, changedKeys, parseJsonObject } from '../lib/forms';
import { formatMoney } from '../lib/format';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import type { Brand, BrandPatch } from '../types/api';

const PAGE_SIZE = 50;

interface FormState {
  slug: string;
  name: string;
  default_commission_amount: string;
  currency: string;
  assets_json: string;
}

function toForm(b?: Brand): FormState {
  return {
    slug: b?.slug ?? '',
    name: b?.name ?? '',
    default_commission_amount: b?.default_commission_amount ?? '',
    currency: b?.currency ?? 'VND',
    assets_json: b ? JSON.stringify(b.assets_json ?? {}, null, 2) : '{}',
  };
}

function BrandForm({ brand, onDone }: { brand?: Brand; onDone: (changed: boolean) => void }) {
  const initial = toForm(brand);
  const [f, setF] = useState(initial);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errs = fieldErrors(error);
  const set = <K extends keyof FormState>(k: K, v: string) => setF((s) => ({ ...s, [k]: v }));

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const assets = parseJsonObject(f.assets_json, 'assets_json');
      const amount = blankToNull(f.default_commission_amount);
      if (!brand) {
        await api.createBrand({
          slug: f.slug.trim(),
          name: f.name.trim(),
          assets_json: assets,
          default_commission_amount: amount,
          currency: f.currency.trim().toUpperCase(),
        });
      } else {
        const body: BrandPatch = { version: brand.version };
        for (const k of changedKeys(initial, f)) {
          if (k === 'name') body.name = f.name.trim();
          else if (k === 'currency') body.currency = f.currency.trim().toUpperCase();
          else if (k === 'default_commission_amount') body.default_commission_amount = amount;
          else if (k === 'assets_json') body.assets_json = assets;
        }
        if (Object.keys(body).length > 1) await api.patchBrand(brand.id, body);
      }
      onDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={brand ? `Sửa brand ${brand.name}` : 'Thêm brand'} onClose={() => onDone(false)}>
      <form onSubmit={onSubmit}>
        <ErrorBox error={error} />
        <Field label="Slug" htmlFor="b-slug" required error={errs.slug} hint="a-z, 0-9, dấu gạch ngang; không đổi được sau khi tạo">
          <input
            id="b-slug"
            value={f.slug}
            onChange={(e) => set('slug', e.target.value)}
            required
            disabled={!!brand}
            pattern="[a-z0-9][a-z0-9\-]{0,63}"
          />
        </Field>
        <Field label="Tên" htmlFor="b-name" required error={errs.name}>
          <input id="b-name" value={f.name} onChange={(e) => set('name', e.target.value)} required maxLength={255} />
        </Field>
        <div className="form-grid">
          <Field label="Hoa hồng mặc định" htmlFor="b-amount" error={errs.default_commission_amount}>
            <input
              id="b-amount"
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              value={f.default_commission_amount}
              onChange={(e) => set('default_commission_amount', e.target.value)}
            />
          </Field>
          <Field label="Tiền tệ" htmlFor="b-currency" required error={errs.currency}>
            <input id="b-currency" value={f.currency} onChange={(e) => set('currency', e.target.value)} required pattern="[A-Za-z]{3}" maxLength={3} />
          </Field>
        </div>
        <Field label="assets_json" htmlFor="b-assets" error={errs.assets_json} hint="Logo, màu… (object JSON)">
          <textarea id="b-assets" rows={4} className="mono" value={f.assets_json} onChange={(e) => set('assets_json', e.target.value)} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={() => onDone(false)} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang lưu…' : 'Lưu'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function BrandsPage() {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const { data, error, loading, reload } = useAsync(() => api.brands({ page, page_size: PAGE_SIZE, q: query }), [page, query]);
  const [editing, setEditing] = useState<Brand | 'new' | null>(null);
  const canEdit = hasRole(user, 'editor');

  return (
    <>
      <PageHeader
        title="Brands"
        actions={
          canEdit && (
            <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
              + Thêm brand
            </button>
          )
        }
      />
      <form
        className="filters"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQuery(q.trim());
        }}
      >
        <div className="field">
          <label htmlFor="brand-q">Tìm</label>
          <input id="brand-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="slug hoặc tên" maxLength={100} />
        </div>
        <button type="submit" className="btn">
          Lọc
        </button>
      </form>
      {loading && !data && <Loading />}
      <ErrorBox error={error} onRetry={reload} />
      {data && data.items.length === 0 && <Empty>Không có brand nào.</Empty>}
      {data && data.items.length > 0 && (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Slug</th>
                  <th scope="col">Tên</th>
                  <th scope="col">Hoa hồng mặc định</th>
                  <th scope="col">
                    <span className="sr-only">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((b) => (
                  <tr key={b.id}>
                    <td className="mono">{b.slug}</td>
                    <td>{b.name}</td>
                    <td>{formatMoney(b.default_commission_amount, b.currency)}</td>
                    <td className="actions">
                      {canEdit && (
                        <button type="button" className="btn btn-small" onClick={() => setEditing(b)}>
                          Sửa
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
        </>
      )}
      {editing && (
        <BrandForm
          brand={editing === 'new' ? undefined : editing}
          onDone={(changed) => {
            setEditing(null);
            if (changed) reload();
          }}
        />
      )}
    </>
  );
}
