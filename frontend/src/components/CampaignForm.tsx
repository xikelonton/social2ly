import { useState, type FormEvent } from 'react';
import { fieldErrors } from '../api/client';
import { allocationTotal, allocationToInputs, inputsToAllocation, type AllocationInputs } from '../lib/allocation';
import { isoToLocalInput, localInputToIso } from '../lib/datetime';
import { blankToNull } from '../lib/forms';
import type { Brand, Campaign, CampaignCreate, CampaignPatch, Website } from '../types/api';
import { ErrorBox, Field, Modal } from './ui';

export interface CampaignFormState {
  name: string;
  slug: string;
  brand_id: string;
  start_at: string;
  end_at: string;
  allocation: AllocationInputs;
  audience: string;
  cost_budget: string;
  currency: string;
  notes: string;
}

export function campaignToForm(c?: Campaign): CampaignFormState {
  return {
    name: c?.name ?? '',
    slug: c?.slug ?? '',
    brand_id: c?.brand_id ? String(c.brand_id) : '',
    start_at: isoToLocalInput(c?.start_at),
    end_at: isoToLocalInput(c?.end_at),
    allocation: allocationToInputs(c?.allocation_json),
    audience: c?.audience ?? '',
    cost_budget: c?.cost_budget ?? '',
    currency: c?.currency ?? 'VND',
    notes: c?.notes ?? '',
  };
}

function requiredIso(v: string, name: string): string {
  const iso = localInputToIso(v);
  if (!iso) throw new Error(`Cần nhập ${name}`);
  return iso;
}

export function buildCampaignCreate(f: CampaignFormState): CampaignCreate {
  return {
    name: f.name.trim(),
    slug: f.slug.trim(),
    brand_id: f.brand_id ? Number(f.brand_id) : null,
    start_at: requiredIso(f.start_at, 'thời gian bắt đầu'),
    end_at: requiredIso(f.end_at, 'thời gian kết thúc'),
    allocation_json: inputsToAllocation(f.allocation),
    audience: f.audience,
    cost_budget: blankToNull(f.cost_budget),
    currency: f.currency.trim().toUpperCase() || 'VND',
    notes: f.notes,
  };
}

export function buildCampaignPatch(initial: CampaignFormState, f: CampaignFormState, version: number): CampaignPatch {
  const body: CampaignPatch = { version };
  if (f.name !== initial.name) body.name = f.name.trim();
  if (f.start_at !== initial.start_at) body.start_at = requiredIso(f.start_at, 'thời gian bắt đầu');
  if (f.end_at !== initial.end_at) body.end_at = requiredIso(f.end_at, 'thời gian kết thúc');
  const a = inputsToAllocation(f.allocation);
  if (JSON.stringify(a) !== JSON.stringify(inputsToAllocation(initial.allocation))) body.allocation_json = a;
  if (f.audience !== initial.audience) body.audience = f.audience;
  if (f.cost_budget !== initial.cost_budget) body.cost_budget = blankToNull(f.cost_budget);
  if (f.notes !== initial.notes) body.notes = f.notes;
  return body;
}

/** Per-website % inputs (allocation_json). */
export function AllocationInputsField({
  websites,
  value,
  onChange,
  error,
}: {
  websites: Website[];
  value: AllocationInputs;
  onChange: (v: AllocationInputs) => void;
  error?: string;
}) {
  const total = allocationTotal(value);
  const usable = websites.filter((w) => w.canonical_website_id === null);
  return (
    <fieldset className="role-set">
      <legend>Phân bổ theo website (%)</legend>
      {usable.length === 0 && <span className="muted small">Chưa có website.</span>}
      <div className="alloc-grid">
        {usable.map((w) => (
          <label key={w.id} className="alloc-row" htmlFor={`alloc-${w.id}`}>
            <span className="truncate">{w.domain}</span>
            <input
              id={`alloc-${w.id}`}
              type="number"
              min={0}
              max={100}
              step={1}
              inputMode="numeric"
              aria-label={`Tỉ lệ % cho ${w.domain}`}
              value={value[String(w.id)] ?? ''}
              onChange={(e) => onChange({ ...value, [String(w.id)]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className={total === 100 || total === 0 ? 'field-hint' : 'field-hint error-text'}>
        Tổng: {total}% {total !== 100 && total !== 0 && '(nên bằng 100%)'} · để trống = dùng trọng số mặc định của website
      </div>
      {error && <div className="field-error">{error}</div>}
    </fieldset>
  );
}

export function CampaignFormDialog({
  campaign,
  websites,
  brands,
  onSubmit,
  onClose,
}: {
  campaign?: Campaign;
  websites: Website[];
  brands: Brand[];
  onSubmit: (initial: CampaignFormState, current: CampaignFormState) => Promise<void>;
  onClose: () => void;
}) {
  const [initial] = useState(() => campaignToForm(campaign));
  const [f, setF] = useState<CampaignFormState>(initial);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errs = fieldErrors(error);
  const set = <K extends keyof CampaignFormState>(k: K, v: CampaignFormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const isEdit = !!campaign;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(initial, f);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Modal title={isEdit ? `Sửa chiến dịch: ${campaign.name}` : 'Tạo chiến dịch'} onClose={onClose} wide>
      <form onSubmit={submit}>
        <ErrorBox error={error} />
        <div className="form-grid">
          <Field label="Tên" htmlFor="c-name" required error={errs.name}>
            <input id="c-name" value={f.name} onChange={(e) => set('name', e.target.value)} required maxLength={255} />
          </Field>
          <Field label="Slug" htmlFor="c-slug" required error={errs.slug} hint={isEdit ? 'Không đổi được' : 'a-z, 0-9, dấu gạch ngang (dùng cho utm_campaign)'}>
            <input
              id="c-slug"
              value={f.slug}
              onChange={(e) => set('slug', e.target.value)}
              required
              disabled={isEdit}
              pattern="[a-z0-9][a-z0-9\-]{1,63}"
              maxLength={64}
            />
          </Field>
          <Field label="Brand" htmlFor="c-brand" error={errs.brand_id} hint={isEdit ? 'Không đổi được' : 'Để trống = nhiều brand'}>
            <select id="c-brand" value={f.brand_id} onChange={(e) => set('brand_id', e.target.value)} disabled={isEdit}>
              <option value="">— Không giới hạn —</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.slug})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Bắt đầu (giờ Việt Nam)" htmlFor="c-start" required error={errs.start_at}>
            <input id="c-start" type="datetime-local" value={f.start_at} onChange={(e) => set('start_at', e.target.value)} required />
          </Field>
          <Field label="Kết thúc (giờ Việt Nam)" htmlFor="c-end" required error={errs.end_at}>
            <input id="c-end" type="datetime-local" value={f.end_at} onChange={(e) => set('end_at', e.target.value)} required />
          </Field>
          <Field label="Ngân sách chi phí" htmlFor="c-budget" error={errs.cost_budget}>
            <input id="c-budget" type="number" min={0} step="0.01" inputMode="decimal" value={f.cost_budget} onChange={(e) => set('cost_budget', e.target.value)} />
          </Field>
          {!isEdit && (
            <Field label="Tiền tệ" htmlFor="c-currency" error={errs.currency}>
              <input id="c-currency" value={f.currency} onChange={(e) => set('currency', e.target.value)} pattern="[A-Za-z]{3}" maxLength={3} />
            </Field>
          )}
          <Field label="Đối tượng" htmlFor="c-audience" error={errs.audience}>
            <input id="c-audience" value={f.audience} onChange={(e) => set('audience', e.target.value)} maxLength={500} />
          </Field>
        </div>
        <AllocationInputsField websites={websites} value={f.allocation} onChange={(v) => set('allocation', v)} error={errs.allocation_json} />
        <Field label="Ghi chú" htmlFor="c-notes" error={errs.notes}>
          <textarea id="c-notes" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} maxLength={5000} />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang lưu…' : isEdit ? 'Lưu thay đổi' : 'Tạo chiến dịch'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
