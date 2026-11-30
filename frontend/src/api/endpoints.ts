/** Typed wrappers around the /api/v1 endpoints (see backend/app/api/*.py). */
import { request, type Query } from './client';
import type {
  AuditEntry,
  Brand,
  BrandCreate,
  BrandPatch,
  CsvCommitResult,
  CsvPreview,
  GlobalStop,
  Job,
  Page,
  SystemInfo,
  User,
  UserCreate,
  UserPatch,
  Voucher,
  VoucherCreate,
  VoucherPatch,
  VoucherRevision,
  Website,
  WebsiteCreate,
  WebsitePatch,
} from '../types/api';

export const MAX_PAGE_SIZE = 100;

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Fallback for non-secure contexts (crypto.randomUUID needs HTTPS or localhost).
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Load every page of a list endpoint (bounded, for small reference lists like websites/brands). */
export async function fetchAll<T>(path: string, query: Query = {}, maxPages = 20): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await request<Page<T>>(path, { query: { ...query, page, page_size: MAX_PAGE_SIZE } });
    out.push(...res.items);
    if (out.length >= res.total || res.items.length === 0) break;
  }
  return out;
}

export const api = {
  me: () => request<User>('/me'),
  systemInfo: () => request<SystemInfo>('/system/info'),
  globalStop: () => request<GlobalStop>('/settings/global-stop'),
  setGlobalStop: (paused: boolean, reason: string) =>
    request<GlobalStop>('/settings/global-stop', { method: 'PUT', body: { paused, reason } }),

  users: (page: number, pageSize: number) => request<Page<User>>('/users', { query: { page, page_size: pageSize } }),
  createUser: (body: UserCreate) => request<User>('/users', { method: 'POST', body }),
  patchUser: (id: number, body: UserPatch) => request<User>(`/users/${id}`, { method: 'PATCH', body }),

  websites: (query: Query) => request<Page<Website>>('/websites', { query }),
  allWebsites: () => fetchAll<Website>('/websites'),
  website: (id: number) => request<Website>(`/websites/${id}`),
  createWebsite: (body: WebsiteCreate) => request<Website>('/websites', { method: 'POST', body }),
  patchWebsite: (id: number, body: WebsitePatch) => request<Website>(`/websites/${id}`, { method: 'PATCH', body }),
  syncWebsite: (id: number) => request<Job>(`/websites/${id}/sync`, { method: 'POST' }),
  job: (id: number) => request<Job>(`/jobs/${id}`),

  brands: (query: Query) => request<Page<Brand>>('/brands', { query }),
  allBrands: () => fetchAll<Brand>('/brands'),
  createBrand: (body: BrandCreate) => request<Brand>('/brands', { method: 'POST', body }),
  patchBrand: (id: number, body: BrandPatch) => request<Brand>(`/brands/${id}`, { method: 'PATCH', body }),

  vouchers: (query: Query) => request<Page<Voucher>>('/vouchers', { query }),
  voucher: (id: number) => request<Voucher>(`/vouchers/${id}`),
  createVoucher: (body: VoucherCreate, idempotencyKey: string) =>
    request<Voucher>('/vouchers', { method: 'POST', body, headers: { 'Idempotency-Key': idempotencyKey } }),
  patchVoucher: (id: number, body: VoucherPatch) => request<Voucher>(`/vouchers/${id}`, { method: 'PATCH', body }),
  verifyVoucher: (id: number, version: number, evidence_ref: string, note: string | null) =>
    request<Voucher>(`/vouchers/${id}/verify`, { method: 'POST', body: { version, evidence_ref, note } }),
  revokeVoucher: (id: number, version: number, reason: string) =>
    request<Voucher>(`/vouchers/${id}/revoke`, { method: 'POST', body: { version, reason } }),
  voucherRevisions: (id: number) => request<VoucherRevision[]>(`/vouchers/${id}/revisions`),
  importPreview: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<CsvPreview>('/vouchers/import', { method: 'POST', query: { mode: 'preview' }, form });
  },
  importCommit: (file: File, idempotencyKey: string) => {
    const form = new FormData();
    form.append('file', file);
    return request<CsvCommitResult>('/vouchers/import', {
      method: 'POST',
      query: { mode: 'commit' },
      form,
      headers: { 'Idempotency-Key': idempotencyKey },
    });
  },

  audit: (query: Query) => request<Page<AuditEntry>>('/audit', { query }),
};
