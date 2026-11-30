/** Typed wrappers around the /api/v1 endpoints (see backend/app/api/*.py). */
import { request, requestBlob, type Query } from './client';
import type {
  CalendarItem,
  AffiliateImportCommit,
  AffiliateImportPreview,
  AffiliateOrder,
  AffiliateOrderEvent,
  AffiliateSyncStarted,
  AnalyticsSummary,
  BreakdownBy,
  BreakdownRow,
  CredentialCheck,
  CredentialIn,
  ExportKind,
  Notification,
  PublishAttempt,
  ReconcileIn,
  Recommendations,
  Approval,
  AssistantQueue,
  AuditEntry,
  BannerSize,
  Campaign,
  CampaignCreate,
  CampaignPatch,
  Destination,
  DestinationCreate,
  DestinationPatch,
  DestinationRevokeResult,
  DestinationVerifyIn,
  GenerateIn,
  GenerateResult,
  ManualConfirmIn,
  Media,
  Post,
  PostPatch,
  Template,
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

  /* ---------- M2: destinations ---------- */
  destinations: (query: Query) => request<Page<Destination>>('/destinations', { query }),
  allDestinations: (query: Query = {}) => fetchAll<Destination>('/destinations', query),
  destination: (id: number) => request<Destination>(`/destinations/${id}`),
  createDestination: (body: DestinationCreate) => request<Destination>('/destinations', { method: 'POST', body }),
  patchDestination: (id: number, body: DestinationPatch) =>
    request<Destination>(`/destinations/${id}`, { method: 'PATCH', body }),
  verifyDestination: (id: number, body: DestinationVerifyIn) =>
    request<Destination>(`/destinations/${id}/verify`, { method: 'POST', body }),
  revokeDestination: (id: number, version: number, reason: string) =>
    request<DestinationRevokeResult>(`/destinations/${id}/revoke`, { method: 'POST', body: { version, reason } }),

  /* ---------- M2: templates ---------- */
  allTemplates: () => fetchAll<Template>('/templates'),

  /* ---------- M2: campaigns ---------- */
  campaigns: (query: Query) => request<Page<Campaign>>('/campaigns', { query }),
  allCampaigns: () => fetchAll<Campaign>('/campaigns'),
  campaign: (id: number) => request<Campaign>(`/campaigns/${id}`),
  createCampaign: (body: CampaignCreate, idempotencyKey: string) =>
    request<Campaign>('/campaigns', { method: 'POST', body, headers: { 'Idempotency-Key': idempotencyKey } }),
  patchCampaign: (id: number, body: CampaignPatch) => request<Campaign>(`/campaigns/${id}`, { method: 'PATCH', body }),
  generatePosts: (id: number, body: GenerateIn, idempotencyKey: string) =>
    request<GenerateResult>(`/campaigns/${id}/generate`, {
      method: 'POST',
      body,
      headers: { 'Idempotency-Key': idempotencyKey },
    }),

  /* ---------- M2: posts ---------- */
  posts: (query: Query) => request<Page<Post>>('/posts', { query }),
  post: (id: number) => request<Post>(`/posts/${id}`),
  postApprovals: (id: number) => request<Approval[]>(`/posts/${id}/approvals`),
  patchPost: (id: number, body: PostPatch) => request<Post>(`/posts/${id}`, { method: 'PATCH', body }),
  regeneratePost: (id: number, version: number) =>
    request<Post>(`/posts/${id}/regenerate`, { method: 'POST', body: { version } }),
  createBanner: (id: number, version: number, size: BannerSize) =>
    request<Post>(`/posts/${id}/banner`, { method: 'POST', body: { version, size } }),
  submitPost: (id: number, version: number) => request<Post>(`/posts/${id}/submit`, { method: 'POST', body: { version } }),
  approvePost: (id: number, version: number, note: string | null = null) =>
    request<Post>(`/posts/${id}/approve`, { method: 'POST', body: { version, note } }),
  rejectPost: (id: number, version: number, reason: string) =>
    request<Post>(`/posts/${id}/reject`, { method: 'POST', body: { version, reason } }),
  revokePostApproval: (id: number, version: number, reason: string) =>
    request<Post>(`/posts/${id}/revoke-approval`, { method: 'POST', body: { version, reason } }),
  schedulePost: (id: number, version: number, scheduled_at: string | null) =>
    request<Post>(`/posts/${id}/schedule`, { method: 'POST', body: { version, scheduled_at } }),
  cancelPost: (id: number, version: number, reason: string) =>
    request<Post>(`/posts/${id}/cancel`, { method: 'POST', body: { version, reason } }),
  manualConfirm: (id: number, body: ManualConfirmIn) =>
    request<Post>(`/posts/${id}/manual-confirm`, { method: 'POST', body }),

  /* ---------- M2: media, calendar, assistant ---------- */
  media: (id: number) => request<Media>(`/media/${id}`),
  mediaFile: (id: number) => requestBlob(`/media/${id}/file`),
  calendar: (query: { start: string; end: string; destination_id?: string | number; website_id?: string | number }) =>
    request<CalendarItem[]>('/calendar', { query }),
  assistantQueue: () => request<AssistantQueue>('/assistant/queue'),
  /* ---------- M3: publishing ops ---------- */
  postAttempts: (id: number) => request<PublishAttempt[]>(`/posts/${id}/attempts`),
  retryPost: (id: number, version: number) => request<Post>(`/posts/${id}/retry`, { method: 'POST', body: { version } }),
  reconcilePost: (id: number, body: ReconcileIn) => request<Post>(`/posts/${id}/reconcile`, { method: 'POST', body }),
  setCredential: (id: number, body: CredentialIn) =>
    request<Destination>(`/destinations/${id}/credential`, { method: 'PUT', body }),
  deleteCredential: (id: number) => request<Destination>(`/destinations/${id}/credential`, { method: 'DELETE' }),
  checkCredential: (id: number) => request<CredentialCheck>(`/destinations/${id}/check-credentials`, { method: 'POST' }),
  pauseDestination: (id: number, version: number, reason: string) =>
    request<Destination>(`/destinations/${id}/pause`, { method: 'POST', body: { version, reason } }),
  resumeDestination: (id: number, version: number, note: string | null = null) =>
    request<Destination>(`/destinations/${id}/resume`, { method: 'POST', body: { version, note } }),
  notifications: (query: Query) => request<Page<Notification>>('/notifications', { query }),
  unackedNotificationCount: async () => {
    const res = await request<Page<Notification>>('/notifications', { query: { unacked: true, page_size: 1 } });
    return typeof res?.total === 'number' ? res.total : 0;
  },
  ackNotification: (id: number) => request<Notification>(`/notifications/${id}/ack`, { method: 'POST' }),

  /* ---------- M4: analytics ---------- */
  analyticsSummary: (query: Query) => request<AnalyticsSummary>('/analytics/summary', { query }),
  analyticsBreakdown: (by: BreakdownBy, query: Query) =>
    request<{ items: BreakdownRow[] }>(`/analytics/${by}`, { query }).then((r) => r.items),
  analyticsRecommendations: (query: Query) => request<Recommendations>('/analytics-recommendations', { query }),
  analyticsExport: (kind: ExportKind, start: string, end: string) =>
    requestBlob('/analytics-export', { query: { kind, start, end }, headers: { Accept: 'text/csv' } }),

  /* ---------- M4: affiliate ---------- */
  affiliateOrders: (query: Query) => request<Page<AffiliateOrder>>('/affiliate/orders', { query }),
  affiliateOrderEvents: (id: number) => request<AffiliateOrderEvent[]>(`/affiliate/orders/${id}/events`),
  affiliateImportPreview: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<AffiliateImportPreview>('/affiliate/import', { method: 'POST', query: { mode: 'preview' }, form });
  },
  affiliateImportCommit: (file: File, idempotencyKey: string) => {
    const form = new FormData();
    form.append('file', file);
    return request<AffiliateImportCommit>('/affiliate/import', {
      method: 'POST',
      query: { mode: 'commit' },
      form,
      headers: { 'Idempotency-Key': idempotencyKey },
    });
  },
  affiliateSyncAccesstrade: (since: string, until: string) =>
    request<AffiliateSyncStarted>('/affiliate/sync/accesstrade', { method: 'POST', body: { since, until } }),
};
