import { useState, type FormEvent } from 'react';
import { fieldErrors } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { useSystemStatus } from '../components/SystemStatus';
import { SyncDialog } from '../components/SyncDialog';
import { Badge, ConfirmDialog, Empty, ErrorBox, Field, Loading, Modal, PageHeader, StatusBadge, ExtLink } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { changedKeys, parseJsonObject } from '../lib/forms';
import { ADAPTER_LABELS, JOB_STATUS_LABELS, label } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import { ADAPTER_TYPES, type AdapterType, type Website, type WebsiteCreate, type WebsitePatch } from '../types/api';

const SYNC_ADAPTERS = new Set(['json_api', 'accesstrade', 'mock']);

interface FormState {
  domain: string;
  name: string;
  base_url: string;
  timezone: string;
  adapter_type: AdapterType;
  config_json: string;
  enabled: boolean;
  weight: string;
  canonical_website_id: string;
  notes: string;
}

function toForm(w?: Website): FormState {
  return {
    domain: w?.domain ?? '',
    name: w?.name ?? '',
    base_url: w?.base_url ?? 'https://',
    timezone: w?.timezone ?? 'Asia/Ho_Chi_Minh',
    adapter_type: (w?.adapter_type as AdapterType) ?? 'manual',
    config_json: w ? JSON.stringify(w.config_json ?? {}, null, 2) : '{}',
    enabled: w?.enabled ?? true,
    weight: String(w?.weight ?? 0),
    canonical_website_id: w?.canonical_website_id ? String(w.canonical_website_id) : '',
    notes: w?.notes ?? '',
  };
}

function WebsiteForm({ website, all, onDone }: { website?: Website; all: Website[]; onDone: (changed: boolean) => void }) {
  const initial = toForm(website);
  const [f, setF] = useState<FormState>(initial);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const errs = fieldErrors(error);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const canonicalChoices = all.filter((w) => w.id !== website?.id && w.canonical_website_id === null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const config = parseJsonObject(f.config_json, 'config_json');
      const weight = Number(f.weight);
      if (!Number.isInteger(weight) || weight < 0 || weight > 100) throw new Error('Trọng số phải là số nguyên 0–100');
      const canonical = f.canonical_website_id ? Number(f.canonical_website_id) : null;
      if (!website) {
        const body: WebsiteCreate = {
          domain: f.domain.trim().toLowerCase(),
          name: f.name.trim(),
          base_url: f.base_url.trim(),
          timezone: f.timezone.trim(),
          adapter_type: f.adapter_type,
          config_json: config,
          enabled: f.enabled,
          weight,
          canonical_website_id: canonical,
          notes: f.notes,
        };
        await api.createWebsite(body);
      } else {
        const body: WebsitePatch = { version: website.version };
        for (const k of changedKeys(initial, f)) {
          if (k === 'domain') continue;
          if (k === 'config_json') body.config_json = config;
          else if (k === 'weight') body.weight = weight;
          else if (k === 'canonical_website_id') body.canonical_website_id = canonical;
          else if (k === 'enabled') body.enabled = f.enabled;
          else if (k === 'adapter_type') body.adapter_type = f.adapter_type;
          else if (k === 'name' || k === 'base_url' || k === 'timezone') body[k] = f[k].trim();
          else if (k === 'notes') body.notes = f.notes;
        }
        if (Object.keys(body).length > 1) await api.patchWebsite(website.id, body);
      }
      onDone(true);
    } catch (e) {
      setError(e);
      setConfirmDisable(false);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (website && website.enabled && !f.enabled) setConfirmDisable(true);
    else void save();
  };

  return (
    <Modal title={website ? `Sửa website ${website.domain}` : 'Thêm website'} onClose={() => onDone(false)} wide>
      <form onSubmit={onSubmit}>
        <ErrorBox error={error} />
        <div className="form-grid">
          <Field label="Domain" htmlFor="w-domain" required error={errs.domain} hint={website ? 'Không đổi được domain' : 'Phải nằm trong allowlist của hệ thống'}>
            <input id="w-domain" value={f.domain} onChange={(e) => set('domain', e.target.value)} required disabled={!!website} placeholder="vd. example.vn" />
          </Field>
          <Field label="Tên" htmlFor="w-name" error={errs.name}>
            <input id="w-name" value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={255} />
          </Field>
          <Field label="Base URL" htmlFor="w-base" required error={errs.base_url} hint="HTTPS, thuộc đúng domain">
            <input id="w-base" type="url" value={f.base_url} onChange={(e) => set('base_url', e.target.value)} required maxLength={500} />
          </Field>
          <Field label="Timezone (IANA)" htmlFor="w-tz" required error={errs.timezone}>
            <input id="w-tz" value={f.timezone} onChange={(e) => set('timezone', e.target.value)} required />
          </Field>
          <Field label="Adapter" htmlFor="w-adapter" error={errs.adapter_type}>
            <select id="w-adapter" value={f.adapter_type} onChange={(e) => set('adapter_type', e.target.value as AdapterType)}>
              {ADAPTER_TYPES.map((a) => (
                <option key={a} value={a}>
                  {label(ADAPTER_LABELS, a)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Trọng số (%)" htmlFor="w-weight" error={errs.weight}>
            <input id="w-weight" type="number" min={0} max={100} step={1} value={f.weight} onChange={(e) => set('weight', e.target.value)} />
          </Field>
          <Field label="Canonical (nếu là alias)" htmlFor="w-canon" error={errs.canonical_website_id}>
            <select id="w-canon" value={f.canonical_website_id} onChange={(e) => set('canonical_website_id', e.target.value)}>
              <option value="">— Không (website gốc) —</option>
              {canonicalChoices.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.domain}
                </option>
              ))}
            </select>
          </Field>
          <div className="field field-check">
            <label>
              <input type="checkbox" checked={f.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Đang bật
            </label>
            <div className="field-hint">Tắt website sẽ dừng job mới và làm voucher của site không đủ điều kiện.</div>
          </div>
        </div>
        <Field
          label="config_json"
          htmlFor="w-config"
          error={errs.config_json}
          hint="Không lưu secret ở đây — dùng secret_ref. json_api cần endpoint."
        >
          <textarea id="w-config" rows={6} className="mono" value={f.config_json} onChange={(e) => set('config_json', e.target.value)} />
        </Field>
        <Field label="Ghi chú" htmlFor="w-notes" error={errs.notes}>
          <textarea id="w-notes" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} maxLength={5000} />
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
      {confirmDisable && (
        <ConfirmDialog
          title="Tắt website?"
          danger
          busy={busy}
          confirmLabel="Tắt website"
          message={
            <p>
              Tắt <strong>{website?.domain}</strong> sẽ dừng mọi job mới và toàn bộ voucher của website này sẽ không đủ điều
              kiện đăng. Tiếp tục?
            </p>
          }
          onConfirm={() => void save()}
          onCancel={() => setConfirmDisable(false)}
        />
      )}
    </Modal>
  );
}

export function WebsitesPage() {
  const { user } = useAuth();
  const { info } = useSystemStatus();
  const { data, error, loading, reload } = useAsync(() => api.allWebsites(), []);
  const [editing, setEditing] = useState<Website | 'new' | null>(null);
  const [syncing, setSyncing] = useState<Website | null>(null);
  const isAdmin = hasRole(user, 'admin');
  const canSync = hasRole(user, 'editor');
  const byId = new Map((data ?? []).map((w) => [w.id, w]));

  return (
    <>
      <PageHeader
        title="Websites"
        actions={
          isAdmin && (
            <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
              + Thêm website
            </button>
          )
        }
      >
        {info && info.allowed_website_domains.length > 0 && (
          <p className="muted small">Allowlist: {info.allowed_website_domains.join(', ')}</p>
        )}
      </PageHeader>
      {loading && !data && <Loading />}
      <ErrorBox error={error} onRetry={reload} />
      {data && data.length === 0 && <Empty>Chưa có website nào{isAdmin ? ' — bấm "Thêm website".' : '.'}</Empty>}
      {data && data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Domain</th>
                <th scope="col">Bật</th>
                <th scope="col">Trọng số</th>
                <th scope="col">Adapter</th>
                <th scope="col">Canonical</th>
                <th scope="col">Timezone</th>
                <th scope="col">Đồng bộ gần nhất</th>
                <th scope="col">
                  <span className="sr-only">Thao tác</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((w) => {
                const canonical = w.canonical_website_id ? byId.get(w.canonical_website_id) : undefined;
                const syncable = w.enabled && !w.canonical_website_id && SYNC_ADAPTERS.has(w.adapter_type);
                return (
                  <tr key={w.id}>
                    <td>
                      <strong>{w.domain}</strong>
                      {w.name && <div className="muted small">{w.name}</div>}
                      <div className="small">
                        <ExtLink href={w.base_url} />
                      </div>
                    </td>
                    <td>{w.enabled ? <Badge tone="badge-green">Bật</Badge> : <Badge tone="badge-red">Tắt</Badge>}</td>
                    <td>{w.weight}%</td>
                    <td>{label(ADAPTER_LABELS, w.adapter_type)}</td>
                    <td>
                      {w.canonical_website_id ? (
                        <>
                          <Badge tone="badge-blue">alias</Badge> → {canonical?.domain ?? `#${w.canonical_website_id}`}
                        </>
                      ) : (
                        <span className="muted">gốc</span>
                      )}
                    </td>
                    <td>{w.timezone}</td>
                    <td>
                      <div>{formatVN(w.last_sync_at)}</div>
                      <StatusBadge status={w.last_sync_status} labels={JOB_STATUS_LABELS} />
                      {w.last_sync_error && <div className="error-text small">{w.last_sync_error}</div>}
                    </td>
                    <td className="actions">
                      {canSync && (
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={!syncable}
                          title={syncable ? 'Đồng bộ voucher từ nguồn' : 'Chỉ đồng bộ được website đang bật, không phải alias, adapter json_api/accesstrade/mock'}
                          onClick={() => setSyncing(w)}
                        >
                          Đồng bộ
                        </button>
                      )}
                      {isAdmin && (
                        <button type="button" className="btn btn-small" onClick={() => setEditing(w)}>
                          Sửa
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <WebsiteForm
          website={editing === 'new' ? undefined : editing}
          all={data ?? []}
          onDone={(changed) => {
            setEditing(null);
            if (changed) reload();
          }}
        />
      )}
      {syncing && (
        <SyncDialog
          website={syncing}
          onClose={(changed) => {
            setSyncing(null);
            if (changed) reload();
          }}
        />
      )}
    </>
  );
}
