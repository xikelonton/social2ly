import { useState, type FormEvent } from 'react';
import { fieldErrors } from '../api/client';
import { ErrorBox, Field } from './ui';
import { isoToLocalInput, localInputToIso } from '../lib/datetime';
import { blankToNull, changedKeys } from '../lib/forms';
import type { Brand, Voucher, VoucherCreate, VoucherPatch, Website } from '../types/api';

export interface VoucherFormState {
  website_id: string;
  brand_id: string;
  external_id: string;
  title: string;
  description: string;
  conditions: string;
  source_url: string;
  landing_url: string;
  affiliate_url: string;
  starts_at: string;
  expires_at: string;
  commission_amount: string;
  currency: string;
  status: '' | 'unverified' | 'pending_review';
}

export function voucherToForm(v?: Voucher): VoucherFormState {
  return {
    website_id: v ? String(v.website_id) : '',
    brand_id: v ? String(v.brand_id) : '',
    external_id: v?.external_id ?? '',
    title: v?.title ?? '',
    description: v?.description ?? '',
    conditions: v?.conditions ?? '',
    source_url: v?.source_url ?? '',
    landing_url: v?.landing_url ?? '',
    affiliate_url: v?.affiliate_url ?? '',
    starts_at: isoToLocalInput(v?.starts_at),
    expires_at: isoToLocalInput(v?.expires_at),
    commission_amount: v?.commission_amount ?? '',
    currency: v?.currency ?? 'VND',
    status: '',
  };
}

export function buildCreate(f: VoucherFormState): VoucherCreate {
  return {
    website_id: Number(f.website_id),
    brand_id: Number(f.brand_id),
    external_id: blankToNull(f.external_id),
    title: f.title.trim(),
    description: f.description,
    conditions: f.conditions,
    source_url: blankToNull(f.source_url),
    landing_url: blankToNull(f.landing_url),
    affiliate_url: blankToNull(f.affiliate_url),
    starts_at: localInputToIso(f.starts_at),
    expires_at: localInputToIso(f.expires_at),
    commission_amount: blankToNull(f.commission_amount),
    currency: f.currency.trim().toUpperCase() || 'VND',
    status: f.status || null,
  };
}

/** Only changed fields are sent, plus the current version (optimistic concurrency). */
export function buildPatch(initial: VoucherFormState, f: VoucherFormState, version: number): VoucherPatch {
  const body: VoucherPatch = { version };
  for (const k of changedKeys(initial, f)) {
    switch (k) {
      case 'brand_id':
        body.brand_id = Number(f.brand_id);
        break;
      case 'title':
        body.title = f.title.trim();
        break;
      case 'description':
      case 'conditions':
        body[k] = f[k];
        break;
      case 'external_id':
      case 'source_url':
      case 'landing_url':
      case 'affiliate_url':
      case 'commission_amount':
        body[k] = blankToNull(f[k]);
        break;
      case 'starts_at':
      case 'expires_at':
        body[k] = localInputToIso(f[k]);
        break;
      case 'currency':
        body.currency = f.currency.trim().toUpperCase();
        break;
      default:
        break; // website_id / status cannot be changed via PATCH
    }
  }
  return body;
}

export function VoucherForm({
  voucher,
  websites,
  brands,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  voucher?: Voucher;
  websites: Website[];
  brands: Brand[];
  submitLabel: string;
  onSubmit: (initial: VoucherFormState, current: VoucherFormState) => Promise<void>;
  onCancel?: () => void;
}) {
  const [initial] = useState(() => voucherToForm(voucher));
  const [f, setF] = useState<VoucherFormState>(initial);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errs = fieldErrors(error);
  const set = <K extends keyof VoucherFormState>(k: K, v: VoucherFormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const isEdit = !!voucher;
  const usableSites = websites.filter((w) => w.canonical_website_id === null || String(w.id) === f.website_id);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(initial, f);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="card">
      <ErrorBox error={error} />
      {isEdit && voucher?.status === 'verified' && (
        <div className="alert alert-warn" role="note">
          Voucher này <strong>đã xác minh</strong>. Mọi thay đổi nội dung sẽ <strong>gỡ trạng thái xác minh</strong> và cần
          xác minh lại trước khi dùng.
        </div>
      )}
      <div className="form-grid">
        <Field label="Website" htmlFor="v-website" required error={errs.website_id} hint={isEdit ? 'Không đổi được website' : undefined}>
          <select id="v-website" value={f.website_id} onChange={(e) => set('website_id', e.target.value)} required disabled={isEdit}>
            <option value="">— Chọn website —</option>
            {usableSites.map((w) => (
              <option key={w.id} value={w.id}>
                {w.domain}
                {w.enabled ? '' : ' (đang tắt)'}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Brand" htmlFor="v-brand" required error={errs.brand_id}>
          <select id="v-brand" value={f.brand_id} onChange={(e) => set('brand_id', e.target.value)} required>
            <option value="">— Chọn brand —</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.slug})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tiêu đề" htmlFor="v-title" required error={errs.title}>
          <input id="v-title" value={f.title} onChange={(e) => set('title', e.target.value)} required maxLength={255} />
        </Field>
        <Field label="Mã ngoài (external_id)" htmlFor="v-ext" error={errs.external_id}>
          <input id="v-ext" value={f.external_id} onChange={(e) => set('external_id', e.target.value)} maxLength={128} />
        </Field>
        <Field label="URL nguồn" htmlFor="v-source" error={errs.source_url} hint="HTTPS, thuộc domain website">
          <input id="v-source" type="url" value={f.source_url} onChange={(e) => set('source_url', e.target.value)} maxLength={1000} />
        </Field>
        <Field label="URL landing" htmlFor="v-landing" error={errs.landing_url} hint="HTTPS, thuộc domain website">
          <input id="v-landing" type="url" value={f.landing_url} onChange={(e) => set('landing_url', e.target.value)} maxLength={1000} />
        </Field>
        <Field
          label="URL affiliate"
          htmlFor="v-affiliate"
          error={errs.affiliate_url}
          hint="Link affiliate đã cấp (ví dụ AccessTrade); để trống nếu dùng landing"
        >
          <input id="v-affiliate" type="url" value={f.affiliate_url} onChange={(e) => set('affiliate_url', e.target.value)} maxLength={1500} />
        </Field>
        <Field label="Bắt đầu (giờ Việt Nam)" htmlFor="v-starts" error={errs.starts_at}>
          <input id="v-starts" type="datetime-local" value={f.starts_at} onChange={(e) => set('starts_at', e.target.value)} />
        </Field>
        <Field label="Hết hạn (giờ Việt Nam)" htmlFor="v-expires" error={errs.expires_at}>
          <input id="v-expires" type="datetime-local" value={f.expires_at} onChange={(e) => set('expires_at', e.target.value)} />
        </Field>
        <Field label="Hoa hồng" htmlFor="v-amount" error={errs.commission_amount}>
          <input
            id="v-amount"
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            value={f.commission_amount}
            onChange={(e) => set('commission_amount', e.target.value)}
          />
        </Field>
        <Field label="Tiền tệ" htmlFor="v-currency" error={errs.currency}>
          <input id="v-currency" value={f.currency} onChange={(e) => set('currency', e.target.value)} pattern="[A-Za-z]{3}" maxLength={3} />
        </Field>
        {!isEdit && (
          <Field label="Trạng thái ban đầu" htmlFor="v-status" error={errs.status} hint="Xác minh là thao tác riêng sau khi tạo">
            <select id="v-status" value={f.status} onChange={(e) => set('status', e.target.value as VoucherFormState['status'])}>
              <option value="">Tự động</option>
              <option value="unverified">Chưa xác minh</option>
              <option value="pending_review">Chờ bổ sung/duyệt</option>
            </select>
          </Field>
        )}
      </div>
      <Field label="Điều kiện" htmlFor="v-conditions" error={errs.conditions}>
        <textarea id="v-conditions" rows={3} value={f.conditions} onChange={(e) => set('conditions', e.target.value)} maxLength={5000} />
      </Field>
      <Field label="Mô tả" htmlFor="v-description" error={errs.description}>
        <textarea id="v-description" rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={5000} />
      </Field>
      <div className="form-actions">
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Hủy
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Đang lưu…' : submitLabel}
        </button>
      </div>
    </form>
  );
}
